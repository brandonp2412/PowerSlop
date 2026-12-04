package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"golang.org/x/sys/unix"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type tariffRequestContact struct {
	Retailer string `json:"retailer"`
	To       string `json:"to"`
	Source   string `json:"source,omitempty"`
}

// These retailers have gaps in the Auckland pricing checklist in README.md.
var tariffRequestContacts = []tariffRequestContact{
	{"Pulse Energy Alliance", "customer.care@pulseenergy.co.nz", "https://www.pulseenergy.co.nz/contact-us/"},
	{"Simply Energy", "solutions@simplyenergy.co.nz", "https://simplyenergy.co.nz/help-and-support/"},
	{"Plus Energy", "support@communitypower.co.nz", "https://communitypower.co.nz/account-enquiries/"},
	{"PowerHub", "info@powerhubgroup.com", "https://www.powerhubgroup.com/contact"},
	{"Power Edge", "support@poweredge.nz", "https://poweredge.nz/contact-us/"},
	{"Aotea Energy", "support@aoteaenergy.com", "https://www.aoteaenergy.com/contact"},
	{"Lodestone Energy", "retailops@lodestone.co.nz", "https://lodestone.co.nz/legal-and-privacy/"},
	{"Paua to the People", "service@pauatothepeople.co.nz", "https://pauatothepeople.co.nz/"},
	{"Tensor NZ", "info@tensor.co.nz", "https://www.tensor.co.nz/complaints/"},
	{"Orange Services", "info@smartorange.co.nz", "https://smartorange.co.nz/"},
}

const tariffRequestSubject = "EIEP14A request for residential electricity tariffs on the Vector network"

const tariffRequestBody = `Hi,

Could you please send me the current generally available residential electricity tariffs for the Vector network in Auckland under clause 11.32G of the Electricity Industry Participation Code? Please reply with the EIEP14A data in JSON or CSV, including the product codes and the rates and eligibility for each plan, including any solar-only or bundled offers.

If you don't currently offer residential plans on this network, could you please confirm that?

Thanks,
Brandon`

type tariffRequestMailConfig struct {
	From        string `json:"from"`
	SMTPAccount string `json:"smtpAccount"`
}

type tariffMailTransport func(context.Context, string, string, string, []byte, bool) error

type tariffSendRecord struct {
	Status string    `json:"status"`
	To     string    `json:"to"`
	At     time.Time `json:"at"`
}

type tariffQueueEntry struct {
	tariffRequestContact
	Status string `json:"status"`
}

func tariffRequests(root string, out io.Writer, args []string) error {
	return sendTariffRequests(root, out, args, mailTransport)
}

func sendTariffRequests(root string, out io.Writer, args []string, transport tariffMailTransport) error {
	f := flag.NewFlagSet("tariff-requests", flag.ContinueOnError)
	retailer := f.String("retailer", "", "limit requests to one retailer")
	to := f.String("to", "", "verified recipient to use with --retailer")
	dryRun := f.Bool("dry-run", false, "show eligible requests without sending")
	if err := f.Parse(args); err != nil {
		return err
	}
	if f.NArg() != 0 {
		return fmt.Errorf("unexpected arguments to tariff-requests")
	}
	var route tariffRequestMailConfig
	if err := privateConfig(filepath.Join(root, "data", "tariff-request-mail.json"), &route); err != nil {
		return err
	}
	if !validMailbox(route.From) || strings.TrimSpace(route.SMTPAccount) == "" || strings.ContainsAny(route.SMTPAccount, "\r\n\x00") {
		return fmt.Errorf("invalid tariff request mail configuration")
	}
	name := strings.TrimSpace(*retailer)
	var entries []tariffQueueEntry
	queuePath := filepath.Join(root, "data", "tariff-request-queue.json")
	if *to != "" {
		if name == "" || !validMailbox(*to) {
			return fmt.Errorf("--to needs --retailer and a valid email address")
		}
		entries = []tariffQueueEntry{{tariffRequestContact{name, *to, ""}, "draft"}}
	} else if b, err := os.ReadFile(queuePath); err == nil {
		if err = json.Unmarshal(b, &entries); err != nil || entries == nil {
			return fmt.Errorf("invalid tariff request queue")
		}
	} else if os.IsNotExist(err) {
		return fmt.Errorf("missing tariff request queue; populate it or specify --retailer and --to")
	} else {
		return err
	}
	dir := filepath.Join(root, "data")
	statePath := filepath.Join(dir, "tariff-request-delivery.json")
	state := map[string]tariffSendRecord{}
	if !*dryRun {
		lock, err := os.OpenFile(filepath.Join(dir, "tariff-request-delivery.lock"), os.O_CREATE|os.O_RDWR|unix.O_NOFOLLOW, 0600)
		if err != nil {
			return err
		}
		defer lock.Close()
		if err = unix.Flock(int(lock.Fd()), unix.LOCK_EX|unix.LOCK_NB); err != nil {
			return fmt.Errorf("tariff sender already running or lock unavailable: %w", err)
		}
		defer unix.Flock(int(lock.Fd()), unix.LOCK_UN)
	}
	if b, err := os.ReadFile(statePath); err == nil {
		if err = json.Unmarshal(b, &state); err != nil || state == nil {
			return fmt.Errorf("invalid tariff delivery state")
		}
	} else if !os.IsNotExist(err) {
		return err
	}
	save := func() error {
		b, err := json.MarshalIndent(state, "", "  ")
		if err != nil {
			return err
		}
		return writePrivateAtomic(statePath, b)
	}
	encoder := json.NewEncoder(out)
	emit := func(e tariffQueueEntry, status string) error {
		return encoder.Encode(struct {
			tariffRequestContact
			Status      string `json:"status"`
			From        string `json:"from"`
			SMTPAccount string `json:"smtpAccount"`
		}{e.tariffRequestContact, status, route.From, route.SMTPAccount})
	}
	found := false
	preflight := false
	var failures []error
	for _, e := range entries {
		if name != "" && !strings.EqualFold(e.Retailer, name) {
			continue
		}
		found = true
		key := strings.ToLower(strings.TrimSpace(e.Retailer))
		if key == "" || !validMailbox(e.To) || (e.Status != "draft" && e.Status != "pending") {
			if err := emit(e, "not-eligible"); err != nil {
				return err
			}
			continue
		}
		if record, ok := state[key]; ok {
			if err := emit(e, "already-"+record.Status); err != nil {
				return err
			}
			continue
		}
		if *dryRun {
			if err := emit(e, "would-send"); err != nil {
				return err
			}
			continue
		}
		if !preflight {
			ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
			err := transport(ctx, root, route.SMTPAccount, "", nil, true)
			cancel()
			if err != nil {
				return err
			}
			preflight = true
		}
		now := time.Now().UTC()
		// Persist before contacting SMTP: a crash or ambiguous failure must not resend automatically.
		state[key] = tariffSendRecord{"uncertain", e.To, now}
		if err := save(); err != nil {
			return err
		}
		message := fmt.Sprintf("From: %s\r\nTo: %s\r\nSubject: %s\r\nDate: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n%s\r\n", route.From, e.To, tariffRequestSubject, now.Format(time.RFC1123Z), strings.ReplaceAll(tariffRequestBody, "\n", "\r\n"))
		ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
		err := transport(ctx, root, route.SMTPAccount, e.To, []byte(message), false)
		cancel()
		if err != nil {
			failures = append(failures, fmt.Errorf("%s: submission uncertain; inspect before retrying: %w", e.Retailer, err))
			if err := emit(e, "uncertain"); err != nil {
				return err
			}
			continue
		}
		state[key] = tariffSendRecord{"smtp-accepted", e.To, now}
		if err := save(); err != nil {
			return err
		}
		if err := emit(e, "smtp-accepted"); err != nil {
			return err
		}
	}
	if name != "" && !found {
		return fmt.Errorf("no tariff request recipient for %q", name)
	}
	return errors.Join(failures...)
}

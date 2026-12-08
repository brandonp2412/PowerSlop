package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/mail"
	"os"
	"path/filepath"
	"strings"
)

// Meridian sends its own files from Powershop's domain, so the EIEP14A sender
// code decides which of the two a file belongs to.
var tariffSenderRetailer = map[string]string{"PSHP": "Powershop", "MERX": "Meridian Energy", "MRDN": "Meridian Energy"}

// localReplyContact finds the contact that sent a tariff reply to a personal
// mailbox, or -1 when the sender cannot be trusted.
func localReplyContact(message *mail.Message, mailbox string, contacts []mailboxContact) (int, string) {
	from := mailAddress(message.Header.Get("From"))
	domain := addressDomain(from)
	if !approvedReply(domain, decodedHeader(message.Header.Get("Subject"))) || !messageTo(message, mailbox) || !publicAuthenticated(message, mailbox, domain) {
		return -1, ""
	}
	for i, contact := range contacts {
		d := addressDomain(contact.Email)
		if d == domain || strings.HasSuffix(d, "."+domain) {
			return i, domain
		}
	}
	return -1, ""
}

// collectLocalReplies writes the tariff attachments retailers sent to a mailbox
// synced on this machine, named as the catalogue builder expects.
func collectLocalReplies(files []string, mailbox, folder string, contacts []mailboxContact) error {
	for _, path := range files {
		if path == "" {
			continue
		}
		data, e := readMail(path, 2*tariffFileLimit)
		if e != nil {
			return e
		}
		message, e := mail.ReadMessage(bytes.NewReader(data))
		if e != nil {
			continue
		}
		sender, domain := localReplyContact(message, mailbox, contacts)
		if sender < 0 {
			continue
		}
		var writeErr error
		e = publicAttachmentPayloads(message, func(payload []byte) {
			i := sender
			if r, e := catalogueHeader(payload); e == nil && domain == "powershop.co.nz" {
				for n, contact := range contacts {
					if contact.Retailer == tariffSenderRetailer[r.Sender] {
						i = n
					}
				}
			}
			name := fmt.Sprintf("%d-%s.eiep", i, publicID(string(payload)))
			if writeErr == nil {
				writeErr = writePrivateAtomic(filepath.Join(folder, name), payload)
			}
		})
		if writeErr != nil {
			return writeErr
		}
		if e != nil {
			continue
		}
	}
	return nil
}

// importLocalMail merges tariff files sent to a personal mailbox into a copy of
// the published dataset, leaving website data as it was.
func importLocalMail(mailbox, previous, output string) error {
	var contacts []mailboxContact
	if e := json.Unmarshal(contactRegistry, &contacts); e != nil {
		return e
	}
	files, e := notmuchFiles(defaultNotmuchConfig(), `date:2026-12-01.. and to:`+mailbox+` and (subject:EIEP14A or subject:"Your requested electricity pricing information")`)
	if e != nil {
		return e
	}
	folder, e := os.MkdirTemp("", "powerslop-import-")
	if e != nil {
		return e
	}
	defer os.RemoveAll(folder)
	replies := filepath.Join(folder, "replies")
	if e = os.Mkdir(replies, 0700); e != nil {
		return e
	}
	if e = collectLocalReplies(files, mailbox, replies, contacts); e != nil {
		return e
	}
	contactsPath, email, scrape := filepath.Join(folder, "contacts.json"), filepath.Join(folder, "email.sqlite"), filepath.Join(folder, "scrape.json")
	if e = os.WriteFile(contactsPath, contactRegistry, 0600); e != nil {
		return e
	}
	if e = buildPublicCatalogue(replies, contactsPath, email); e != nil {
		return e
	}
	if e = publicPipelineCLI([]string{"empty-scrape", scrape}); e != nil {
		return e
	}
	if e = pipelineMerge(email, scrape, previous, output, ""); e != nil {
		return e
	}
	published, e := os.ReadFile(output)
	if e != nil {
		return e
	}
	if bytes.Contains(bytes.ToLower(published), []byte(strings.ToLower(mailbox))) {
		os.Remove(output)
		return fmt.Errorf("private material in output")
	}
	before, e := tariffDigest(previous)
	if e != nil {
		return e
	}
	after, e := tariffDigest(output)
	if e != nil {
		return e
	}
	if before == after {
		fmt.Println("unchanged")
	} else {
		fmt.Println("changed")
	}
	return nil
}

// tariffDigest identifies the emailed rates and plan names in a dataset,
// ignoring bookkeeping.
func tariffDigest(path string) (string, error) {
	db, e := pipelineReadDB(path)
	if e != nil {
		return "", e
	}
	defer db.Close()
	var all []any
	for _, query := range []string{
		"select * from tariff_rates order by retailer,tariff_key,network,nsp,price_category,loss_category,valid_from,rate",
		"select * from plans order by 1,2,3",
	} {
		rows, e := pipelineRows(db, query)
		if e != nil {
			return "", e
		}
		all = append(all, rows)
	}
	b, e := json.Marshal(all)
	return publicID(string(b)), e
}

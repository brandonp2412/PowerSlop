package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

type MatrixConfig struct{ Homeserver, UserID, RoomID, TokenEnv, TokenRef string }

func notifyMatrix(root string) error {
	cfgPath := filepath.Join(root, "data", "matrix.json")
	b, e := os.ReadFile(cfgPath)
	if os.IsNotExist(e) {
		fmt.Println("Matrix notification not configured; private room and credentials required.")
		return nil
	}
	if e != nil {
		return e
	}
	var c MatrixConfig
	if e = json.Unmarshal(b, &c); e != nil {
		return e
	}
	token := os.Getenv(c.TokenEnv)
	if c.TokenRef != "" {
		ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, "python3", filepath.Join(root, "credentials.py"), "resolve", "--root", root)
		input, _ := json.Marshal(map[string]string{"secretRef": c.TokenRef})
		cmd.Stdin = bytes.NewReader(input)
		result, err := cmd.Output()
		if err != nil || json.Unmarshal(result, &token) != nil {
			return errors.New("Matrix credential resolution failed")
		}
	}
	if !strings.HasPrefix(c.Homeserver, "https://") || c.UserID == "" || !strings.HasPrefix(c.RoomID, "!") || token == "" {
		return errors.New("Matrix private room or credentials not configured")
	}
	report, e := os.ReadFile(filepath.Join(root, "reports", "latest.md"))
	if e != nil {
		return e
	}
	household, err := loadHousehold(root)
	if err != nil {
		return err
	}
	snapshot, err := parseNotificationSnapshot(string(report), household.CurrentRetailer)
	if err != nil {
		fmt.Println("Matrix notification withheld:", err)
		return nil
	}
	state := filepath.Join(root, "data", "matrix-last-verified.json")
	var old notificationSnapshot
	if previous, err := os.ReadFile(state); err == nil {
		if err = json.Unmarshal(previous, &old); err != nil {
			return err
		}
	} else if !os.IsNotExist(err) {
		return err
	}
	save := func() error {
		data, err := json.Marshal(snapshot)
		if err != nil {
			return err
		}
		if err = os.WriteFile(state+".tmp", data, 0600); err != nil {
			return err
		}
		return os.Rename(state+".tmp", state)
	}
	reason := notificationReason(snapshot, old)
	if reason == "" {
		// Preserve the last notified baseline for small changes on the same window.
		if old.Current.Plan == "" || old.Window != snapshot.Window {
			return save()
		}
		return nil
	}
	cli, e := mautrix.NewClient(c.Homeserver, id.UserID(c.UserID), token)
	if e != nil {
		return errors.New("Matrix initialization failed")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	// This sender is not configured for E2EE. Refuse encrypted or public rooms to protect private data.
	var enc event.EncryptionEventContent
	e = cli.StateEvent(ctx, id.RoomID(c.RoomID), event.StateEncryption, "", &enc)
	if e == nil {
		return errors.New("Encrypted Matrix room requires an E2EE-capable sender")
	}
	if !errors.Is(e, mautrix.MNotFound) {
		return errors.New("Cannot verify Matrix encryption state")
	}
	var join event.JoinRulesEventContent
	if e = cli.StateEvent(ctx, id.RoomID(c.RoomID), event.StateJoinRules, "", &join); e != nil || join.JoinRule != event.JoinRuleInvite {
		return errors.New("Matrix room is not confirmed invite-only")
	}
	msg := fmt.Sprintf("Powerslop: %s is cheaper. Ongoing savings: $%.2f/year. First-year savings: $%.2f. Full private report: ~/powerslop/reports/latest.md", snapshot.Best.Plan, snapshot.Current.Ongoing-snapshot.Best.Ongoing, snapshot.Current.FirstYear-snapshot.Best.FirstYear)
	if reason == "current tariff changed" {
		msg = fmt.Sprintf("Powerslop: %s changed its rates. Annual cost for the same consumption: $%.2f to $%.2f. Full private report: ~/powerslop/reports/latest.md", snapshot.Current.Plan, old.Current.Ongoing, snapshot.Current.Ongoing)
	}
	if _, e = cli.SendMessageEvent(ctx, id.RoomID(c.RoomID), event.EventMessage, &event.MessageEventContent{MsgType: event.MsgNotice, Body: msg}); e != nil {
		return errors.New("Matrix delivery failed")
	}
	return save()
}

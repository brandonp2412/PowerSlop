package main

import (
	"net/mail"
	"regexp"
	"strings"
	"testing"
)

func followUpMessage(t *testing.T, headers, body string) *mail.Message {
	t.Helper()
	m, err := mail.ReadMessage(strings.NewReader("From: x@retailer.example\r\nTo: tariffs@example.test\r\nSubject: EIEP14A request\r\nMessage-ID: <abc@retailer.example>\r\n" + headers + "\r\n" + body))
	if err != nil {
		t.Fatal(err)
	}
	return m
}

func TestFollowUpTriggersOnlyOnLocationRequests(t *testing.T) {
	quoted := "\r\n--------------- Original Message ---------------\r\nThis is a general market data request, not a request for any individual account, ICP, consumption data or switching.\r\n"
	for name, c := range map[string]struct {
		headers, body string
		want          bool
	}{
		"contact asks for address": {"", "Kia ora,\r\nCan you please provide the address you are wanting the information for and we can get our pricing team to provide as requested.\r\n", true},
		"nova asks for icp":        {"", "To assist you, could you please provide either:\r\nYour full supply address, or\r\nYour ICP number.\r\n" + quoted, true},
		"quoted request only":      {"", "Thanks, we have received your message.\r\n" + quoted, false},
		"powershop autoreply":      {"Auto-Submitted: auto-replied\r\n", "Please provide your ICP number.\r\n", false},
		"bulk precedence":          {"Precedence: bulk\r\n", "Please send your address.\r\n", false},
		"mercury acknowledgement":  {"", "Your question has been received. You should expect a response from us within 24 hours.\r\n", false},
	} {
		if _, got := publicFollowUpFor(followUpMessage(t, c.headers, c.body)); got != c.want {
			t.Errorf("%s: got %v, want %v", name, got, c.want)
		}
	}
}

func TestFollowUpNeverSharesAnICP(t *testing.T) {
	if regexp.MustCompile(`\d{10}[A-Z0-9]{5}`).MatchString(tariffFollowUpBody) || strings.Contains(strings.ToLower(tariffFollowUpBody), "vector network in auckland") == false {
		t.Fatal("follow-up body must name the network and contain no ICP")
	}
}

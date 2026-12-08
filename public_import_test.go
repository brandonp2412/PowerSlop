package main

import (
	"archive/zip"
	"bytes"
	"database/sql"
	"encoding/base64"
	"net/mail"
	"strings"
	"testing"
)

func TestPublicRegisterAndUnitNormalising(t *testing.T) {
	if got := publicRegisterTokens("WE D-0 WE-14 UN-24"); got != "WE-14 UN-24" {
		t.Fatalf("bare content code should be dropped, got %q", got)
	}
	if _, ok := publicAllowedTokens("IN-24 SEPK-6", "register"); !ok {
		t.Fatal("standard registers should be accepted")
	}
	if _, ok := publicAllowedTokens("XX-24", "register"); ok {
		t.Fatal("unknown content code should be rejected")
	}
	if unit, ok := publicUnit("day"); !ok || unit != "Day" {
		t.Fatalf("unit case should be normalised, got %q", unit)
	}
}

func TestReplacedSourceURLOnlyAllowedForOlderDatasets(t *testing.T) {
	stack := pipelineSources["stack"]
	if !pipelineSourceURLValid(stack, "https://cnergy.co.nz/", true) || pipelineSourceURLValid(stack, "https://cnergy.co.nz/", false) {
		t.Fatal("replaced URL must be legacy-only")
	}
}

// Adding a contact must not make the already published dataset unreadable.
func TestOlderDatasetMayLackNewContacts(t *testing.T) {
	path := t.TempDir() + "/old.sqlite"
	if err := publicPipelineCLI([]string{"empty-email", path}); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec("delete from providers where retailer='Aotea Energy'"); err != nil {
		t.Fatal(err)
	}
	if verifyPipelineDB(db, true) != nil || verifyPipelineDB(db, false) == nil {
		t.Fatal("missing contact must be accepted for older datasets only")
	}
}

func TestZippedTariffFileOverOldLimitIsAccepted(t *testing.T) {
	var archive bytes.Buffer
	z := zip.NewWriter(&archive)
	f, err := z.Create("large.csv")
	if err != nil {
		t.Fatal(err)
	}
	want := "HDR,PRCSCHD," + strings.Repeat("x", attachmentLimit+1)
	if _, err = f.Write([]byte(want)); err != nil {
		t.Fatal(err)
	}
	if err = z.Close(); err != nil {
		t.Fatal(err)
	}
	m, err := mail.ReadMessage(strings.NewReader("Content-Type: application/zip\r\nContent-Disposition: attachment; filename=t.zip\r\nContent-Transfer-Encoding: base64\r\n\r\n" + base64.StdEncoding.EncodeToString(archive.Bytes())))
	if err != nil {
		t.Fatal(err)
	}
	got := 0
	if err = publicAttachmentPayloads(m, func(b []byte) { got = len(b) }); err != nil || got != len(want) {
		t.Fatalf("got %d bytes, want %d (%v)", got, len(want), err)
	}
}

func TestPublicDayTypesExpandWeekdaysAndWeekends(t *testing.T) {
	for in, want := range map[string]string{"WD": "MON TUE WED THU FRI", "WE": "SAT SUN", "MON FRI": "MON FRI", "": ""} {
		got, ok := publicTokens(publicDayTypes(in), publicDays)
		if !ok || got != want {
			t.Fatalf("%q: got %q %v", in, got, ok)
		}
	}
}

func TestPublicPlanNamesRejectPrivateText(t *testing.T) {
	for _, name := range []string{"Octopus Flexi - Standard User", "Residential Multisaver Plan MS26", "EV Night (Low User) 9pm–7am"} {
		if _, ok := publicPlanName(name); !ok {
			t.Fatalf("rejected %q", name)
		}
	}
	for _, name := range []string{"", "ask someone@example.com", "ICP 0000000000AB123", "see www.example.com", "<script>", strings.Repeat("a", 101)} {
		if _, ok := publicPlanName(name); ok {
			t.Fatalf("accepted %q", name)
		}
	}
}

func TestPublicResidentialCustomerGroups(t *testing.T) {
	for group, want := range map[string]bool{"Residential": true, "Domestic - residential": true, "Business": false, "Domestic - business": false} {
		if publicResidential(group) != want {
			t.Fatalf("%q: want %v", group, want)
		}
	}
}

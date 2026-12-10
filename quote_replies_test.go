package main

import "testing"

func TestParseQuoteRates(t *testing.T) {
	d, v, gst := parseQuoteRates("Your daily charge is $2.60 per day and usage is 21.0 cents per kWh, including GST.")
	if d != 2.60 || v < 0.2099 || v > 0.2101 || gst != "includes GST" {
		t.Fatalf("got %v %v %q", d, v, gst)
	}
	d, v, gst = parseQuoteRates("Thanks for your request, we will be in touch. Prices exclude GST.")
	if d != 0 || v != 0 || gst != "excludes GST" {
		t.Fatalf("incomplete offer must give no rates: %v %v %q", d, v, gst)
	}
	d, v, _ = parseQuoteRates("$3.00/day and $0.25/kWh")
	if d != 3 || v != 0.25 {
		t.Fatalf("got %v %v", d, v)
	}
}

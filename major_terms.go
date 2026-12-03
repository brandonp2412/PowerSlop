package main

import (
	"fmt"
	"io"
	"strings"
	"time"
)

type publicOfferWindow struct {
	Days       []int
	Start, End int
	Multiplier float64
}

type publicOfferRule struct {
	Label   string
	Windows []publicOfferWindow
}

type publicOfferCredit struct {
	Label, Condition string
	Monthly          float64
	Months           int
}

type publicOffer struct {
	Name, Source, Status string
	Rules                []publicOfferRule
	Credits              []publicOfferCredit
	Notes                []string
}

type publicOfferSnapshot struct {
	VerifiedOn string
	Offers     []publicOffer
	Failures   []struct{ Name, Source, Error string }
}

func publicOfferText(s string) string {
	return strings.NewReplacer("|", " / ", "\r", " ", "\n", " ", "<", "&lt;", ">", "&gt;").Replace(s)
}

func offerWindowText(w publicOfferWindow) (string, error) {
	if w.Start < 0 || w.End > 1440 || w.Start >= w.End || !finite(w.Multiplier) || w.Multiplier < 0 || w.Multiplier > 1 || len(w.Days) == 0 {
		return "", fmt.Errorf("invalid offer window")
	}
	names := []string{"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"}
	days := []string{}
	seen := map[int]bool{}
	for _, d := range w.Days {
		if d < 0 || d > 6 || seen[d] {
			return "", fmt.Errorf("invalid offer day")
		}
		seen[d] = true
		days = append(days, names[d])
	}
	label := strings.Join(days, ", ")
	if len(days) == 7 {
		label = "Every day"
	}
	return fmt.Sprintf("%s %02d:%02d–%02d:%02d: %.0f%% of usage rate", label, w.Start/60, w.Start%60, w.End/60, w.End%60, w.Multiplier*100), nil
}

func writeMajorTerms(w io.Writer, root string, asOf time.Time) error {
	var snapshot publicOfferSnapshot
	ok, err := readOptionalJSON(root, "major-offer-terms.json", &snapshot)
	if err != nil || !ok {
		return err
	}
	verified, err := day(snapshot.VerifiedOn)
	if err != nil || verified.After(asOf) || asOf.Sub(verified) > 31*24*time.Hour {
		fmt.Fprintln(w, "\n## Independently published offer terms\n\nSource refresh stale; public offers withheld.")
		return nil
	}
	fmt.Fprintf(w, "\n## Independently published offer terms\n\nOfficial provider pages, checked %s. The published usage discounts and conditional credits do not establish an ICP-qualified tariff. The comparison does not use them to infer an annual price.\n\n| Plan | Usage schedule | Conditional credits | Remaining conditions |\n|---|---|---|---|\n", snapshot.VerifiedOn)
	for _, o := range snapshot.Offers {
		if o.Name == "" || !strings.HasPrefix(o.Source, "https://") || strings.ContainsAny(o.Source, "|()\r\n") || o.Status != "Public terms only; no ICP tariff" {
			return fmt.Errorf("invalid public offer")
		}
		windows, credits := []string{}, []string{}
		for _, r := range o.Rules {
			for _, v := range r.Windows {
				s, err := offerWindowText(v)
				if err != nil {
					return err
				}
				windows = append(windows, publicOfferText(r.Label)+": "+s)
			}
		}
		for _, c := range o.Credits {
			if !validMarketAmount(c.Monthly) || c.Months <= 0 || c.Months > 120 || c.Condition == "" {
				return fmt.Errorf("invalid offer credit")
			}
			credits = append(credits, fmt.Sprintf("%s: $%.2f/month × %d (%s)", publicOfferText(c.Label), c.Monthly, c.Months, publicOfferText(c.Condition)))
		}
		if len(windows) == 0 {
			windows = append(windows, "—")
		}
		if len(credits) == 0 {
			credits = append(credits, "—")
		}
		fmt.Fprintf(w, "| [%s](%s) | %s | %s | %s |\n", publicOfferText(o.Name), o.Source, strings.Join(windows, "; "), strings.Join(credits, "; "), publicOfferText(strings.Join(o.Notes, " ")))
	}
	for _, f := range snapshot.Failures {
		fmt.Fprintf(w, "\n- %s: refresh unavailable; prior terms not presented as current.\n", publicOfferText(f.Name))
	}
	return nil
}

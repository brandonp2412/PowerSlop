package main

import (
	"fmt"
	"io"
	"strings"
	"time"
)

func writeProviderCosts(w io.Writer, d DirectMarket, months []observedMonth, totalKWh float64) {
	fmt.Fprintln(w, "\n## Mandatory and conditional household charges\n\nThe comparison applies GST-inclusive electricity rates to measured usage only where the schedule is known. It uses official published prices without account acceptance and combines first-year subscriptions with electricity costs only when a full year of consumption is available.\n\n| Plan | Ongoing full-month household subtotal | First-year subscription | Ongoing annual subscription | Outstanding charges / scenarios |\n|---|---:|---:|---:|---|")
	noControlled := false
	for _, c := range d.Catalogues {
		for _, r := range c.ConditionalRates {
			if r.ExactICP && r.ControlledRegisterAbsent {
				noControlled = true
			}
		}
	}
	for _, c := range d.Catalogues {
		for _, r := range c.ConditionalRates {
			if totalKWh > 8000 && strings.Contains(strings.ToLower(r.Name), "low user") {
				continue
			}
			if strings.ContainsAny(c.Retailer+r.Name, "|\r\n") {
				continue
			}
			ongoing, first, annual, note := "—", "—", "—", ""
			total, n := 0.0, 0
			for _, m := range months {
				if !m.full() {
					continue
				}
				v, e := conditionalObservedCost(r, m)
				if e != nil {
					total, n = 0, 0
					break
				}
				total += v
				n++
			}
			if r.BroadbandOngoingMonthly != nil && validMarketAmount(*r.BroadbandOngoingMonthly) && n > 0 {
				ongoing = fmt.Sprintf("$%.2f", total/float64(n)+*r.BroadbandOngoingMonthly)
				annual = fmt.Sprintf("$%.2f", 12*(*r.BroadbandOngoingMonthly))
				if r.BroadbandFirstYear != nil && validMarketAmount(*r.BroadbandFirstYear) {
					first = fmt.Sprintf("$%.2f", *r.BroadbandFirstYear)
				}
				note = "Ongoing subscription; separately disclosed installation and equipment charges apply if required."
				if r.StandardInstallFree {
					note = "Standard installation and connection free on eligible 12-month plan; non-standard work and hardware only if required."
				}
			}
			if r.WeeklyInvoiceFee != nil && validMarketAmount(*r.WeeklyInvoiceFee) && n > 0 {
				f := *r.WeeklyInvoiceFee
				days, fullDays := 0, 0
				for _, m := range months {
					days += m.days()
					if m.full() {
						fullDays += m.days()
					}
				}
				lo, hi := weeklyInvoiceBounds(fullDays)
				ongoing = fmt.Sprintf("$%.2f–$%.2f", (total+float64(lo)*f)/float64(n), (total+float64(hi)*f)/float64(n))
				a, z := weeklyInvoiceBounds(days)
				gst := "displayed fee"
				if r.WeeklyInvoiceGSTInclusive {
					gst = "incl. GST (price card explicitly ex GST)"
				}
				note = fmt.Sprintf("Weekly invoice fee $%.2f %s; %d–%d invoices in observed period ($%.2f–$%.2f). 52–53 invoices/year ($%.2f–$%.2f); billing weekday not established.", f, gst, a, z, float64(a)*f, float64(z)*f, 52*f, 53*f)
			}
			if r.PaymentCardFee != nil && r.PaymentMerchantFee != nil && r.ClosureFee != nil && validMarketAmount(*r.PaymentCardFee) && validMarketAmount(*r.PaymentMerchantFee) && validMarketAmount(*r.ClosureFee) && n > 0 {
				note = fmt.Sprintf("Free internet banking; card $%.2f or merchant $%.2f per top-up. 52 top-ups: $%.2f or $%.2f; closure $%.2f separately.", *r.PaymentCardFee, *r.PaymentMerchantFee, 52*(*r.PaymentCardFee), 52*(*r.PaymentMerchantFee), *r.ClosureFee)
				ongoing = fmt.Sprintf("$%.2f (free top-ups)", total/float64(n))
			}
			if r.ControlledRate != nil && validMarketAmount(*r.ControlledRate) && validMarketAmount(r.Peak) && validMarketAmount(r.Daily) {
				lo, hi := 0.0, 0.0
				for _, m := range months {
					lo += float64(m.days())*r.Daily + m.kwh()*min(r.Peak, *r.ControlledRate)
					hi += float64(m.days())*r.Daily + m.kwh()*max(r.Peak, *r.ControlledRate)
				}
				note = fmt.Sprintf("The observed-period cost ranges from $%.2f to $%.2f before unverified fees and discounts. An exact total requires the actual split between registers.", lo, hi)
				if noControlled && r.ExactICP {
					base, monthly, count := 0.0, 0.0, 0
					for _, m := range months {
						v, e := replayElectricity(m.Readings, m.Start, m.End, r.Daily, func(time.Time) (float64, error) { return r.Peak, nil })
						if e != nil {
							continue
						}
						base += v
						if m.full() {
							monthly += v
							count++
						}
					}
					if count > 0 {
						ongoing = fmt.Sprintf("$%.2f", monthly/float64(count))
					}
					note = fmt.Sprintf("Current exact ICP corroborated by no-controlled-register qualification; observed electricity subtotal $%.2f. Published tariff, excluding unquantified optional discounts.", base)
				}

			}
			if r.IntroCreditMonthly != nil && validMarketAmount(*r.IntroCreditMonthly) && r.IntroCreditMonths > 0 && n > 0 {
				credit := *r.IntroCreditMonthly
				ongoing = fmt.Sprintf("$%.2f", total/float64(n))
				note = fmt.Sprintf("Eligible introductory offer: $%.2f/month for %d months ($%.2f total). Observed full-month average with the credit: $%.2f.", credit, r.IntroCreditMonths, credit*float64(r.IntroCreditMonths), total/float64(n)-credit)
			}
			if r.IntroCreditOnce != nil && validMarketAmount(*r.IntroCreditOnce) && n > 0 {
				credit := *r.IntroCreditOnce
				ongoing = fmt.Sprintf("$%.2f", total/float64(n))
				note = fmt.Sprintf("Eligible introductory credit: $%.2f one time. Observed full-month average with the credit spread over 12 months: $%.2f.", credit, total/float64(n)-credit/12)
			}
			if r.IntroBundleDaily != nil && validMarketAmount(*r.IntroBundleDaily) && n > 0 {
				charge := *r.IntroBundleDaily
				days := 0
				for _, m := range months {
					if m.full() {
						days += m.days()
					}
				}
				first = fmt.Sprintf("$%.2f (365 days)", charge*365)
				note = fmt.Sprintf("First-year offer: $%.2f/month on the observed full months including the $%.2f/day base mobile tier. Higher data tiers cost extra. %s", (total+float64(days)*charge)/float64(n), charge, publicOfferText(strings.TrimSpace(r.Note)))
			}
			if note != "" {
				fmt.Fprintf(w, "| %s — %s | %s | %s | %s | %s |\n", c.Retailer, r.Name, ongoing, first, annual, note)
			}
		}
	}
}

func weeklyInvoiceBounds(days int) (int, int) { return days / 7, (days + 6) / 7 }

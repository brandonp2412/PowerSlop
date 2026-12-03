package main

import (
	"errors"
	"fmt"
	"sort"
	"strings"
)

type accountAudit struct {
	MatchedDocuments, MatchedPayments                                                                                                                           int
	GrossDocumentCharges, GrossDocumentCredits, RecordedPayments, Reversals, NetPayments, NetDocumentCharges, GrossConsumption, NetConsumedCost, UnusedPackPaid int64
}

// Statement totals exclude cash transactions. Invoices issued for pack
// purchases offset the voucher charge with its transfer, and are net zero.
// Legacy POWERPACK records occur in equal charge/credit pairs. Reject
// unknown transaction codes rather than classify them by amount alone.
func reconcileAccount(h accountHistory, t ledgerTotals) (accountAudit, error) {
	var a accountAudit
	type payment struct {
		date   string
		amount int64
	}
	posted := map[payment]int{}
	var reversed []payment
	seenBills := map[string]bool{}
	seenTransactions := map[string]bool{}
	lastDocument := ""
	for _, b := range h.Bills {
		if b.ID == "" || seenBills[b.ID] || b.TotalCharges == nil || b.TotalCredits == nil {
			return a, errors.New("missing or duplicate document identity/totals")
		}
		seenBills[b.ID] = true
		if _, e := day(b.ToDate); e != nil {
			return a, errors.New("invalid document date")
		}
		if b.ToDate > lastDocument {
			lastDocument = b.ToDate
		}
		charges, credits := int64(0), int64(0)
		legacyPacks := map[int64]int{}
		for _, edge := range b.Transactions.Edges {
			n := edge.Node
			if seenTransactions[n.ID] {
				return a, errors.New("transaction appears in multiple billing documents")
			}
			seenTransactions[n.ID] = true
			v, e := moneyCents(n.Amounts.GrossDetails.AmountAsISO20022)
			if e != nil || v < 0 {
				return a, errors.New("unclassified negative or invalid transaction")
			}
			switch {
			case n.Consumption != nil:
				charges += v
			case n.ReasonCode == "IMPORTED_CHARGE" && b.BillType == "PRE_KRAKEN":
				charges += v
			case n.ReasonCode == "VOUCHER_CHARGE" && b.BillType == "INVOICE":
				charges += v
			case n.ReasonCode == "BALANCE_TRANSFER" && strings.HasPrefix(n.Title, "Purchase of "):
				charges += v
			case n.ReasonCode == "BALANCE_TRANSFER" && n.Title == "Transaction from voucher balance transfer":
				credits += v
			case n.ReasonCode == "VOUCHER_CREDIT" || n.ReasonCode == "WELCOME_CREDIT" || n.ReasonCode == "GOODWILL_PAYMENT":
				credits += v
			case n.ReasonCode == "POWERPACK" && b.BillType == "PRE_KRAKEN":
				legacyPacks[v]++
			case n.ReasonCode == "" && n.Title == "Direct debit":
				posted[payment{n.PostedDate, v}]++
			case n.ReasonCode == "" && n.Title == "Reversal - Payment not processed":
				reversed = append(reversed, payment{n.PostedDate, v})
			default:
				return a, errors.New("unclassified ledger transaction")
			}
		}
		for value, count := range legacyPacks {
			if count%2 != 0 {
				return a, errors.New("unpaired legacy powerpack transaction")
			}
			charges += value * int64(count/2)
			credits += value * int64(count/2)
		}
		if charges != b.TotalCharges.GrossTotal || credits != b.TotalCredits.GrossTotal {
			return a, fmt.Errorf("billing document totals differ (%s)", b.BillType)
		}
		a.MatchedDocuments++
		a.GrossDocumentCharges += charges
		a.GrossDocumentCredits += credits
	}
	a.NetDocumentCharges = a.GrossDocumentCharges - a.GrossDocumentCredits
	// Every posted debit must match a portal payment by date and amount. A
	// newer payment can be present before the next statement is issued.
	available := map[payment]int{}
	for _, v := range h.Balance.Payments {
		if v.TransactionType != "DD_REGULAR_COLLECTION" || v.Amount < 0 {
			return a, errors.New("unsupported payment type or amount")
		}
		if v.Status != "CLEARED" && v.Status != "HISTORIC" && v.Status != "THIRD_PARTY" {
			return a, errors.New("unsettled or unknown payment status")
		}
		if _, e := day(v.PaymentDate); e != nil {
			return a, errors.New("invalid payment date")
		}
		key := payment{v.PaymentDate, v.Amount}
		available[key]++
		a.RecordedPayments += v.Amount
		if posted[key] > 0 {
			posted[key]--
			a.MatchedPayments++
		} else if v.PaymentDate <= lastDocument {
			return a, errors.New("unmatched payment in issued document period")
		}
	}
	for _, n := range posted {
		if n != 0 {
			return a, errors.New("posted payment missing from portal payment list")
		}
	}
	// A reversal must be matched to an earlier equal payment exactly once.
	sort.Slice(reversed, func(i, j int) bool { return reversed[i].date < reversed[j].date })
	for _, v := range reversed {
		var best payment
		for key, n := range available {
			if n > 0 && key.amount == v.amount && key.date <= v.date && key.date > best.date {
				best = key
			}
		}
		if best.date == "" {
			return a, errors.New("payment reversal cannot be matched")
		}
		available[best]--
		a.Reversals += v.amount
	}
	a.NetPayments = a.RecordedPayments - a.Reversals
	// The zero-balance account can reconcile directly without interpreting
	// an undocumented sign convention for positive/negative account balances.
	if t.AccountBalance != 0 || a.NetPayments != a.NetDocumentCharges {
		return a, errors.New("opening balance, outstanding credit or payment differences remain")
	}
	if t.RefundedPackFace != 0 {
		return a, errors.New("refunded packs require explicit cash-refund evidence")
	}
	if t.UnusedPackFace != 0 && t.UnusedPackPaid == 0 {
		return a, errors.New("partially redeemed pack cost allocation not established")
	}
	a.GrossConsumption = t.Consumption + t.ImportedCharges
	if a.GrossConsumption != t.PackFace-t.UnusedPackFace {
		return a, errors.New("consumption and redeemed pack values differ")
	}
	a.UnusedPackPaid = t.UnusedPackPaid
	a.NetConsumedCost = a.GrossConsumption - t.RealizedPackSavings - t.WelcomeCredits - t.GoodwillCredits
	if a.NetConsumedCost+a.UnusedPackPaid != a.NetPayments || t.PackCash-t.WelcomeCredits-t.GoodwillCredits != a.NetPayments {
		return a, errors.New("cash, consumption, discounts and unused packs do not reconcile")
	}
	return a, nil
}

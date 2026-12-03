package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type ledgerMoney struct {
	Amount   string
	Currency string
}

type ledgerTransaction struct {
	ID, Title, ReasonCode, PostedDate string
	Amounts                           struct {
		GrossDetails struct{ AmountAsISO20022 ledgerMoney }
	}
	Consumption *struct {
		StartDate, EndDate, Quantity, Unit string
		UsageCost, SupplyCharge            int64
	}
}

type accountHistory struct {
	PropertyMatchedByICP bool
	RefreshedAt          string
	Bills                []struct {
		ID, BillType, FromDate, ToDate string
		TotalCharges, TotalCredits     *struct{ GrossTotal int64 }
		Transactions                   struct {
			TotalCount int
			PageInfo   struct{ HasNextPage bool }
			Edges      []struct{ Node ledgerTransaction }
		}
	}
	Vouchers []struct {
		ID                    string
		VoucherValue, Balance int64
		RefundedAt            *string
		Charge                struct {
			GrossAmountDetails struct{ AmountAsISO20022 ledgerMoney }
		}
		Redemptions []struct {
			IsReversed bool
			Credit     struct{ GrossAmount int64 }
		}
	}
	Balance struct {
		Balance  int64
		Payments []struct {
			ID, Status, TransactionType, PaymentDate string
			Amount                                   int64
		}
	}
}

type ledgerTotals struct {
	Documents, Transactions, Segments, Payments                                                                                                                                                                int
	Consumption, ImportedCharges, PackCash, UnusedPackPaid, PackFace, UnusedPackFace, RealizedPackSavings, RefundedPackFace, SettledCash, OtherPaymentRecords, AccountBalance, WelcomeCredits, GoodwillCredits int64
}

func moneyCents(m ledgerMoney) (int64, error) {
	if m.Currency != "NZD" {
		return 0, errors.New("non-NZD ledger amount")
	}
	s := strings.Split(m.Amount, ".")
	if len(s) != 2 || len(s[1]) != 2 {
		return 0, errors.New("invalid ledger amount")
	}
	return strconv.ParseInt(strings.Join(s, ""), 10, 64)
}

func summarizeLedger(h accountHistory) (ledgerTotals, error) {
	t := ledgerTotals{Documents: len(h.Bills), AccountBalance: h.Balance.Balance}
	if !h.PropertyMatchedByICP {
		return t, errors.New("ledger not property matched")
	}
	seen := map[string]ledgerTransaction{}
	for _, b := range h.Bills {
		if b.Transactions.PageInfo.HasNextPage || b.Transactions.TotalCount != len(b.Transactions.Edges) {
			return t, errors.New("incomplete billing document")
		}
		for _, edge := range b.Transactions.Edges {
			n := edge.Node
			if n.ID == "" {
				return t, errors.New("missing transaction identifier")
			}
			if old, ok := seen[n.ID]; ok {
				a, _ := json.Marshal(old)
				b, _ := json.Marshal(n)
				if string(a) != string(b) {
					return t, errors.New("contradictory duplicate transaction")
				}
				continue
			}
			seen[n.ID] = n
			t.Transactions++
			amount, e := moneyCents(n.Amounts.GrossDetails.AmountAsISO20022)
			if e != nil {
				return t, e
			}
			if n.Consumption != nil {
				c := n.Consumption
				if c.Unit != "kWh" || c.UsageCost+c.SupplyCharge-amount > 1 || amount-c.UsageCost-c.SupplyCharge > 1 {
					return t, errors.New("consumption transaction does not reconcile")
				}
				t.Consumption += amount
				t.Segments++
			} else {
				switch n.ReasonCode {
				case "IMPORTED_CHARGE":
					t.ImportedCharges += amount
				case "WELCOME_CREDIT":
					t.WelcomeCredits += amount
				case "GOODWILL_PAYMENT":
					t.GoodwillCredits += amount
				}
			}
		}
	}
	ids := map[string]bool{}
	for _, v := range h.Vouchers {
		if v.ID == "" || ids[v.ID] || v.VoucherValue < 0 || v.Balance < 0 || v.Balance > v.VoucherValue {
			return t, errors.New("invalid or duplicate voucher")
		}
		ids[v.ID] = true
		paid, e := moneyCents(v.Charge.GrossAmountDetails.AmountAsISO20022)
		if e != nil || paid < 0 || paid > v.VoucherValue {
			return t, errors.New("invalid voucher price")
		}
		t.PackFace += v.VoucherValue
		t.PackCash += paid
		if v.RefundedAt != nil {
			t.RefundedPackFace += v.VoucherValue
			continue
		}
		t.UnusedPackFace += v.Balance
		if v.Balance == v.VoucherValue {
			t.UnusedPackPaid += paid
		}
		redeemed := int64(0)
		for _, r := range v.Redemptions {
			if !r.IsReversed {
				redeemed += r.Credit.GrossAmount
			}
		}
		if redeemed+v.Balance != v.VoucherValue {
			return t, errors.New("voucher redemptions do not reconcile")
		}
		if v.Balance == 0 {
			t.RealizedPackSavings += v.VoucherValue - paid
		}
	}
	ids = map[string]bool{}
	for _, v := range h.Balance.Payments {
		if v.ID == "" || ids[v.ID] {
			return t, errors.New("duplicate payment")
		}
		ids[v.ID] = true
		t.Payments++
		if v.Status == "CLEARED" {
			t.SettledCash += v.Amount
		} else {
			t.OtherPaymentRecords += v.Amount
		}
	}
	return t, nil
}

func writeAccountLedger(w io.Writer) error {
	path := filepath.Join(filepath.Dir(meterManifestPath()), "powershop-account-history.json")
	raw, e := os.ReadFile(path)
	if os.IsNotExist(e) {
		return nil
	}
	if e != nil {
		return e
	}
	var h accountHistory
	if e = json.Unmarshal(raw, &h); e != nil {
		return e
	}
	t, e := summarizeLedger(h)
	fmt.Fprintln(w, "\n## Authenticated account ledger")
	if e != nil {
		fmt.Fprintln(w, "\nLedger totals withheld: "+e.Error())
		return nil
	}
	dollars := func(n int64) float64 { return float64(n) / 100 }
	fmt.Fprintf(w, "\n%d billing documents, %d unique transactions, %d itemised consumption segments, %d payment records. Retrieved %s.\n\n", t.Documents, t.Transactions, t.Segments, t.Payments, h.RefreshedAt)
	fmt.Fprintln(w, "| Ledger component | NZD |\n|---|---:|")
	for _, v := range []struct {
		name   string
		amount int64
	}{
		{"Itemised electricity charges", t.Consumption}, {"Legacy imported charges (not assumed additional consumption)", t.ImportedCharges}, {"Cleared payment records", t.SettledCash}, {"Other payment statuses (not assumed cleared)", t.OtherPaymentRecords}, {"Powerpack purchase value paid (not additional cash expenditure)", t.PackCash}, {"Powerpack face value purchased", t.PackFace}, {"Unused pack face value", t.UnusedPackFace}, {"Fully redeemed pack savings", t.RealizedPackSavings}, {"Refunded pack face value (not cash refund)", t.RefundedPackFace}, {"Welcome credits recorded", t.WelcomeCredits}, {"Goodwill credits recorded", t.GoodwillCredits}, {"Reported account balance", t.AccountBalance},
	} {
		fmt.Fprintf(w, "| %s | $%.2f |\n", v.name, dollars(v.amount))
	}
	fmt.Fprintln(w, "\nThe itemised gross amounts match the usage and supply components to within one cent per line due to rounding. These ledger categories are not additive.")
	a, err := reconcileAccount(h, t)
	if err != nil {
		fmt.Fprintln(w, "\nFull cash reconciliation withheld: "+err.Error())
		return nil
	}
	fmt.Fprintf(w, "\n**%d/%d billing documents reconcile exactly.** %d posted direct debits match portal payment records by date and amount.\n\n", a.MatchedDocuments, t.Documents, a.MatchedPayments)
	fmt.Fprintln(w, "| Reconciled cash and consumption | NZD |\n|---|---:|")
	for _, v := range []struct {
		name   string
		amount int64
	}{
		{"Gross document charges (includes internal transfers)", a.GrossDocumentCharges},
		{"Gross document credits (includes internal transfers)", a.GrossDocumentCredits},
		{"Net document charges", a.NetDocumentCharges},
		{"Recorded payments before reversals", a.RecordedPayments},
		{"Reversed payment", a.Reversals},
		{"Net recorded cash paid", a.NetPayments},
		{"Gross consumed electricity (including matching legacy charges)", a.GrossConsumption},
		{"Net consumed electricity after redeemed discounts and account credits", a.NetConsumedCost},
		{"Cash allocated to unused Powerpacks", a.UnusedPackPaid},
	} {
		fmt.Fprintf(w, "| %s | $%.2f |\n", v.name, dollars(v.amount))
	}
	fmt.Fprintln(w, "\nNet consumed electricity plus unused pack cost equals net recorded payments, with a zero reported balance. The reconciliation covers the retrieved retailer ledger. Historic and third-party payments still lack independent verification against bank statements.")
	return nil
}

package main

import (
	"encoding/json"
	"testing"
)

func TestAccountLedgerSeparatesMoney(t *testing.T) {
	var h accountHistory
	if e := json.Unmarshal([]byte(`{"propertyMatchedByICP":true,"bills":[{"transactions":{"totalCount":1,"edges":[{"node":{"id":"a","amounts":{"grossDetails":{"amountAsISO20022":{"amount":"3.00","currency":"NZD"}}},"consumption":{"unit":"kWh","usageCost":200,"supplyCharge":100}}}]}}],"vouchers":[{"id":"p","voucherValue":500,"balance":500,"charge":{"grossAmountDetails":{"amountAsISO20022":{"amount":"4.00","currency":"NZD"}}}}],"balance":{"balance":0,"payments":[{"id":"cash","amount":400,"status":"CLEARED"}]}}`), &h); e != nil {
		t.Fatal(e)
	}
	x, e := summarizeLedger(h)
	if e != nil || x.Consumption != 300 || x.SettledCash != 400 || x.UnusedPackFace != 500 || x.RealizedPackSavings != 0 {
		t.Fatal(x, e)
	}
	h.Bills = append(h.Bills, h.Bills[0])
	x, e = summarizeLedger(h)
	if e != nil || x.Consumption != 300 {
		t.Fatal(x, e)
	}
	h.Bills[0].Transactions.PageInfo.HasNextPage = true
	if _, e = summarizeLedger(h); e == nil {
		t.Fatal("accepted incomplete history")
	}
}

func TestReconciledAccountRejectsWrongCashAndDocumentTotals(t *testing.T) {
	var h accountHistory
	if err := json.Unmarshal([]byte(`{"propertyMatchedByICP":true,"bills":[{"id":"b","billType":"PRE_KRAKEN","toDate":"2026-01-03","totalCharges":{"grossTotal":300},"totalCredits":{"grossTotal":0},"transactions":{"totalCount":2,"edges":[{"node":{"id":"c","reasonCode":"IMPORTED_CHARGE","amounts":{"grossDetails":{"amountAsISO20022":{"amount":"3.00","currency":"NZD"}}}}},{"node":{"id":"d","title":"Direct debit","postedDate":"2026-01-02","amounts":{"grossDetails":{"amountAsISO20022":{"amount":"3.00","currency":"NZD"}}}}}]}}],"balance":{"balance":0,"payments":[{"id":"p","paymentDate":"2026-01-02","amount":300,"status":"CLEARED","transactionType":"DD_REGULAR_COLLECTION"}]}}`), &h); err != nil {
		t.Fatal(err)
	}
	totals := ledgerTotals{ImportedCharges: 300, PackFace: 300, PackCash: 300}
	a, err := reconcileAccount(h, totals)
	if err != nil || a.NetPayments != 300 || a.NetConsumedCost != 300 || a.MatchedDocuments != 1 {
		t.Fatal(a, err)
	}
	h.Bills[0].TotalCharges.GrossTotal++
	if _, err = reconcileAccount(h, totals); err == nil {
		t.Fatal("wrong document total accepted")
	}
	h.Bills[0].TotalCharges.GrossTotal--
	h.Balance.Payments[0].Amount--
	if _, err = reconcileAccount(h, totals); err == nil {
		t.Fatal("wrong cash accepted")
	}
}

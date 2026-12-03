package main

import (
	"bytes"
	"fmt"
	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/extension"
	"github.com/yuin/goldmark/parser"
	"os"
	"path/filepath"
)

func renderReportHTML(root string) error {
	dir := filepath.Join(root, "reports")
	md, e := os.ReadFile(filepath.Join(dir, "latest.md"))
	if e != nil {
		return e
	}
	var body bytes.Buffer
	renderer := goldmark.New(goldmark.WithExtensions(extension.Table), goldmark.WithParserOptions(parser.WithAutoHeadingID()))
	if e = renderer.Convert(md, &body); e != nil {
		return e
	}
	page := fmt.Sprintf(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Powerslop electricity report</title><style>
 :root{color-scheme:light dark;font-family:system-ui,sans-serif}body{margin:0;line-height:1.55}main{max-width:1200px;margin:auto;padding:2rem 1rem 4rem}h1{font-size:2rem;letter-spacing:-.045em}h2{font-size:1.25rem;margin-top:2rem}table{border-collapse:collapse;width:100%%;font-variant-numeric:tabular-nums}td,th{padding:.55rem .7rem;border-bottom:1px solid #8885;text-align:left}th{background:#8881}td,th{vertical-align:top}#actual-consumption-tariff-comparison+p+table td:last-child,#actual-consumption-tariff-comparison+p+p+table td:last-child,#actual-consumption-tariff-comparison+p+table th:last-child,#actual-consumption-tariff-comparison+p+p+table th:last-child{text-align:left;width:32%%}#auckland-market-coverage~table td:last-child,#auckland-market-coverage~table th:last-child{text-align:left}td:not(:first-child),th:not(:first-child){text-align:right}#additional-retailer-eligibility-and-pricing-evidence+p+table td,#additional-retailer-eligibility-and-pricing-evidence+p+table th{text-align:left;vertical-align:top}#additional-retailer-eligibility-and-pricing-evidence+p+table th:first-child{width:15%%}#additional-retailer-eligibility-and-pricing-evidence+p+table th:nth-child(2){width:24%%}table:has(a[href="https://app.cnergy.co.nz/quote"]) td,table:has(a[href="https://app.cnergy.co.nz/quote"]) th{text-align:left;vertical-align:top}li{margin:.25rem 0}p{max-width:75ch}@media(max-width:600px){main{padding:1rem .75rem;min-width:0}table{display:block;overflow-x:auto;max-width:100%%}td,th{padding:.4rem;font-size:.8rem;min-width:5rem}td:first-child,th:first-child{min-width:9rem}td:last-child,th:last-child{min-width:12rem}p,li{overflow-wrap:anywhere}}</style></head><body><main>%s</main></body></html>`, body.String())
	path := filepath.Join(dir, "latest.html")
	if e = os.WriteFile(path+".tmp", []byte(page), 0600); e != nil {
		return e
	}
	return os.Rename(path+".tmp", path)
}

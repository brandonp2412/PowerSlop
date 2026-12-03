// The caller supplies the transport for this read-only provider.
// Queries reconstructed from Powershop's publicly served web application,
// observed 2026-12-01. No credentials, account IDs or session state in this module.
export const endpoint = "https://api.powershop.nz/v1/graphql/";

export const operations = Object.freeze({
  accounts: {
    evidence: "live",
    query:
      "query GetAccounts($allowedBrandCodes:[BrandChoices]) { viewer { accounts(allowedBrandCodes:$allowedBrandCodes) { number ... on AccountType { properties { id address meterPoints { marketIdentifier } } } } } }",
  },
  frequencies: {
    evidence: "live",
    query:
      'query ReadingFrequencies { __type(name:"ReadingFrequencyType") { enumValues { name } } }',
  },
  measurements: {
    evidence: "live actual half-hour, hourly and daily readings",
    query:
      'query GetMeasurements($accountNumber:String!,$propertyId:ID!,$first:Int,$after:String,$startOn:Date,$endOn:Date,$readingFrequencyType:ReadingFrequencyType!) { account(accountNumber:$accountNumber) { property(id:$propertyId) { measurements(first:$first,after:$after,startOn:$startOn,endOn:$endOn,timezone:"Pacific/Auckland",utilityFilters:[{electricityFilters:{readingDirection:CONSUMPTION,readingQuality:COMBINED,readingFrequencyType:$readingFrequencyType}}]) { ... on MeasurementConnection { pageInfo { hasNextPage endCursor } edges { node { value unit readAt ... on IntervalMeasurementType { startAt endAt } metaData { utilityFilters { ... on ElectricityFiltersOutput { readingQuality readingFrequencyType } } } } } } } } } }',
  },
  agreements: {
    evidence: "live",
    query:
      "query GetAccountPropertyAgreements($accountNumber:String!,$propertyId:ID!) { account(accountNumber:$accountNumber) { property(id:$propertyId) { meterPoints { marketIdentifier networkHistory(active:true,first:1){edges{node{distributor{code}}}} activeAgreement{...AgreementFields} agreements{...AgreementFields} registers{identifier activeFrom activeTo} } } } } fragment AgreementFields on Agreement { displayName description validFrom validTo rates { label displayLabel hasDiscount formattedRateExcludingTax formattedRateExcludingTaxIncludingDiscount formattedRateIncludingTax formattedRateIncludingTaxIncludingDiscount bandCategory unitType touBucketName } timeOfUseSchemes { timeslots { timeslot activeFrom activeTo weekdays weekends saturdays sundays season { name startDay startMonth endDay endMonth } } } }",
  },
  bills: {
    evidence: "live",
    query:
      "query GetBills($accountNumber:String!,$count:Int,$cursor:String!){account(accountNumber:$accountNumber){bills(first:$count,after:$cursor,includeOpenStatements:true,includeBillsWithoutPDF:true,includeHistoricStatements:true){pageInfo{hasNextPage endCursor}edges{node{id billType fromDate toDate issuedDate __typename ... on PeriodBasedDocumentType{totalCharges{grossTotal} totalCredits{grossTotal} transactions(first:50){totalCount pageInfo{hasNextPage endCursor} edges{node{id postedDate title reasonCode amounts{grossDetails{amountAsISO20022{amount currency}}} ... on BillCharge{consumption{startDate endDate quantity unit usageCost supplyCharge}}}}}} ... on StatementType{totalCharges{grossTotal} totalCredits{grossTotal} transactions(first:50){totalCount edges{node{id postedDate title reasonCode amounts{grossDetails{amountAsISO20022{amount currency}}} ... on Charge{consumption{startDate endDate quantity unit usageCost supplyCharge}}}}}} ... on InvoiceType{totalCharges{grossTotal} totalCredits{grossTotal} transactions(first:50){totalCount pageInfo{hasNextPage endCursor} edges{node{id postedDate title reasonCode amounts{grossDetails{amountAsISO20022{amount currency}}} ... on BillCharge{consumption{startDate endDate quantity unit usageCost supplyCharge}}}}}}}}}}}",
  },
  billingPeriods: {
    evidence: "live",
    query:
      "query GetBillingPeriods($accountNumber:String!){account(accountNumber:$accountNumber){agreements{id isActive validFrom validTo isRevoked meterPoint{marketIdentifier} chargingPeriods(first:100){edges{node{fromDate toDate isReversed}}}} billingOptions{periodLength periodLengthMultiplier isFixed currentBillingPeriodStartDate currentBillingPeriodEndDate nextBillingDate periodStartDay}}}",
  },
  vouchers: {
    evidence: "live",
    query:
      "query GetVouchersForAccount($accountNumber:ID!,$redeemableOnly:Boolean!,$first:Int,$after:String){vouchersForAccount(accountNumber:$accountNumber,redeemableOnly:$redeemableOnly,first:$first,after:$after){edges{node{id displayName availableFrom purchasedAt balance voucherValue refundedAt clientParams charge{grossAmountDetails{amountAsISO20022{amount currency}} reason displayNote} redemptions{claimedAt isReversed credit{grossAmount netAmount salesTaxAmount reason note}}}}pageInfo{hasNextPage endCursor}}}",
  },
  balance: {
    evidence: "live",
    query:
      "query GetAccountBalance($accountNumber:String!){account(accountNumber:$accountNumber){... on AccountType{balance(includeAllLedgers:true)} payments(first:100){edges{node{id amount paymentDate status transactionType}}pageInfo{hasNextPage endCursor}}}}",
  },
  transactions: {
    evidence: "frontend",
    query:
      "query GetTransactions($accountNumber:String!,$ledgerNumber:String!,$count:Int,$cursor:String!){account(accountNumber:$accountNumber){transactions(first:$count,after:$cursor,includeAllLedgers:false,ledgerNumber:$ledgerNumber){pageInfo{hasNextPage endCursor}edges{node{id isHeld isIssued postedDate title amount balanceCarriedForward reasonCode ... on Charge{consumption{startDate endDate}}}}}}}",
  },
});

export function requireObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw Error("Invalid " + label + " response");
  }
  return value;
}

export function selectProperty(viewer, icp) {
  if (typeof icp !== "string" || !icp) {
    throw Error("ICP required");
  }
  const matches = [];

  for (const a of viewer?.viewer?.accounts ?? []) {
    for (const p of a.properties ?? []) {
      if (p.meterPoints?.some((m) => m.marketIdentifier === icp)) {
        matches.push({ accountNumber: a.number, propertyId: p.id });
      }
    }
  }

  if (
    matches.length !== 1 ||
    !matches[0].accountNumber ||
    !matches[0].propertyId
  ) {
    throw Error("Expected one matching ICP");
  }
  return matches[0];
}

export function decimalKWh(value) {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" &&
          /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value)
        ? Number(value)
        : NaN;
  if (!Number.isFinite(n) || n < 0) {
    throw Error("Invalid reading");
  }
  return n;
}

export function normalizeMeasurements(nodes, minutes) {
  if (![5, 15, 30, 60].includes(minutes) || !Array.isArray(nodes)) {
    throw Error("Invalid interval input");
  }
  const rows = new Map();
  const offset = /T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

  for (const n of nodes) {
    if (n?.metaData?.utilityFilters?.readingQuality !== "ACTUAL") {
      continue;
    }
    if (!offset.test(n.startAt ?? "") || !offset.test(n.endAt ?? "")) {
      throw Error("Measurement timestamp needs explicit offset");
    }
    const a = Date.parse(n.startAt),
      z = Date.parse(n.endAt);
    if (
      !Number.isFinite(a) ||
      !Number.isFinite(z) ||
      z - a !== minutes * 60000 ||
      a % (minutes * 60000) !== 0
    ) {
      throw Error("Unexpected measurement interval");
    }
    if (String(n.unit).toLowerCase() !== "kwh") {
      throw Error("Unexpected measurement unit");
    }
    const v = decimalKWh(n.value);
    if (rows.has(a) && rows.get(a) !== v) {
      throw Error("Conflicting reading");
    }
    rows.set(a, v);
  }

  return [...rows]
    .sort((a, b) => a[0] - b[0])
    .map(([at, kwh]) => ({ timestamp: new Date(at).toISOString(), kwh }));
}

export async function paginate(
  readPage,
  { maxPages = 30, pause = async () => {} } = {},
) {
  const values = [],
    cursors = new Set();
  let cursor = null;

  for (let i = 0; i < maxPages; i++) {
    const result = await readPage(cursor);
    if (
      !Array.isArray(result?.edges) ||
      typeof result.pageInfo?.hasNextPage !== "boolean"
    ) {
      throw Error("Invalid connection");
    }
    for (const e of result.edges) {
      if (!e?.node) {
        throw Error("Missing connection node");
      }
      values.push(e.node);
    }
    if (!result.pageInfo.hasNextPage) {
      return values;
    }
    cursor = result.pageInfo.endCursor;
    if (typeof cursor !== "string" || !cursor || cursors.has(cursor)) {
      throw Error("Invalid pagination cursor");
    }
    cursors.add(cursor);
    await pause();
  }

  throw Error("Pagination limit exceeded");
}

export class PowershopProvider {
  constructor(transport) {
    if (typeof transport !== "function") {
      throw Error("Read-only transport required");
    }
    this.transport = transport;
  }
  async read(operation, variables = {}) {
    if (!Object.hasOwn(operations, operation)) {
      throw Error("Unrecognized read operation");
    }
    return requireObject(
      await this.transport(operations[operation].query, variables),
      operation,
    );
  }
  async identify(icp) {
    return selectProperty(
      await this.read("accounts", { allowedBrandCodes: ["POWERSHOP"] }),
      icp,
    );
  }
  async getFrequencies() {
    const result = await this.read("frequencies");
    if (!Array.isArray(result.__type?.enumValues)) {
      throw Error("Missing frequency schema");
    }
    return result.__type.enumValues.map((x) => x.name);
  }
  async getMeasurements(
    property,
    { startOn, endOn, frequency, minutes, pause },
  ) {
    const expected = {
      FIVE_MIN_INTERVAL: 5,
      FIFTEEN_MIN_INTERVAL: 15,
      THIRTY_MIN_INTERVAL: 30,
      HOUR_INTERVAL: 60,
    };
    if (
      expected[frequency] !== minutes ||
      !expected[frequency] ||
      !/^\d{4}-\d{2}-\d{2}$/.test(startOn) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(endOn) ||
      startOn > endOn
    ) {
      throw Error("Invalid measurement range/frequency");
    }
    const nodes = await paginate(
      async (after) => {
        const d = await this.read("measurements", {
          ...property,
          first: 200,
          after,
          startOn,
          endOn,
          readingFrequencyType: frequency,
        });
        return d.account?.property?.measurements;
      },
      { pause },
    );
    return normalizeMeasurements(nodes, minutes);
  }
  async getAgreements(property) {
    const d = await this.read("agreements", property);
    if (!Array.isArray(d.account?.property?.meterPoints)) {
      throw Error("Missing agreements");
    }
    return d.account.property.meterPoints;
  }
  async getBills({ accountNumber }) {
    return paginate(async (cursor) => {
      const d = await this.read("bills", {
        accountNumber,
        count: 50,
        cursor: cursor ?? "",
      });
      return d.account?.bills;
    });
  }
  async getBillingPeriods({ accountNumber }) {
    const d = await this.read("billingPeriods", { accountNumber });
    const account = requireObject(d.account, "account");
    if (!Array.isArray(account.agreements)) {
      throw Error("Missing billing agreements");
    }
    return {
      agreements: account.agreements,
      billingOptions: requireObject(account.billingOptions, "billing options"),
    };
  }
  async getBalance({ accountNumber }) {
    const d = await this.read("balance", { accountNumber });
    const account = requireObject(d.account, "account");
    if (
      !Object.hasOwn(account, "balance") ||
      !Array.isArray(account.payments?.edges)
    ) {
      throw Error("Missing balance or payment connection");
    }
    // Do not assume money units or convert a balance to an invoice cost.
    return {
      balance: account.balance,
      payments: account.payments.edges.map((e) =>
        requireObject(e.node, "payment"),
      ),
    };
  }
  async getTransactions({ accountNumber, ledgerNumber }) {
    if (typeof ledgerNumber !== "string" || !ledgerNumber) {
      throw Error("Explicit ledger required");
    }
    return paginate(async (cursor) => {
      const d = await this.read("transactions", {
        accountNumber,
        ledgerNumber,
        count: 50,
        cursor: cursor ?? "",
      });
      return d.account?.transactions;
    });
  }
  async getVouchers({ accountNumber }, redeemableOnly = false) {
    return paginate(async (after) => {
      const d = await this.read("vouchers", {
        accountNumber,
        redeemableOnly,
        first: 50,
        after,
      });
      return d.vouchersForAccount;
    });
  }
}

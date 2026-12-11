// Navigation structure and peer-page line list (shared by server and client code).
export const VIEWS: { group: string; items: [string, string][] }[] = [
  { group: "Financial Statements", items: [["income-statement", "Income Statement"], ["balance-sheet", "Balance Sheet"], ["cash-flow", "Cash Flow"], ["segments", "Segments"], ["industry", "Industry Specific"]] },
  { group: "Analysis", items: [["ratios", "Key Ratios"], ["peers", "Peer Comparison"]] },
  { group: "Data Quality", items: [["checks", "Data Checks"], ["changes", "Change Log"]] },
];

export const PEER_LINES = ["total_revenue", "gross_profit", "op_income", "net_income", "cfo", "capex", "rnd", "total_assets",
  "total_common_equity", "st_borrowings", "curr_ltd", "lt_debt", "total_cash_sti", "eps_diluted"];

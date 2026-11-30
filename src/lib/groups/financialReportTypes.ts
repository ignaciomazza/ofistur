export type GroupReportMoney = {
  currency: string;
  sale?: number;
  paid?: number;
  balance?: number;
  operatorCollected?: number;
  operatorPaid: number;
  operatorDue: number;
};
export type GroupFinancialReportRow = {
  id: number;
  number: number | null;
  name: string;
  creationDate: string | null;
  departureDate: string | null;
  returnDate: string | null;
  money: GroupReportMoney[];
};
export type GroupFinancialReportPage = {
  items: GroupFinancialReportRow[];
  nextCursor: number | null;
};

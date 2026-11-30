import { describe, expect, it } from "vitest";
import { cashMovementOrigin, invoiceOriginWhere, parseOperationOrigin } from "@/lib/operationOrigin";

describe("operation origin keeps existing reports stable and scopes group data",()=>{
  it("keeps the ordinary report as the default and rejects unknown filters",()=>{
    expect(parseOperationOrigin(undefined)).toBe("standard");
    expect(parseOperationOrigin("bad")).toBeNull();
    expect(parseOperationOrigin(undefined,"all")).toBe("all");
  });
  it("preserves the previous reservation ownership filter",()=>{
    expect(invoiceOriginWhere(42,"standard")).toEqual({booking:{id_agency:42}});
  });
  it("includes only the authenticated agency when combining sources",()=>{
    expect(invoiceOriginWhere(42,"all")).toEqual({OR:[{booking:{id_agency:42}},{id_agency:42,travel_group_id:{not:null}}]});
  });
  it("does not confuse group identifiers with ordinary cash movement identifiers",()=>{
    expect(cashMovementOrigin("group_receipt:5:payment:1")).toBe("groups");
    expect(cashMovementOrigin("receipt:5:payment:1")).toBe("standard");
  });
});

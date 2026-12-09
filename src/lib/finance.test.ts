import { describe, expect, it } from "vitest";
import {
  ageReceivables,
  agingBucket,
  balanceDue,
  computeTotals,
  daysBetween,
  documentNumber,
  invoiceState,
  lineAmount,
  marginPercent,
  minutesToQuantity,
  monthsEndingAt,
  parseLines,
  parseQuantity,
  parseTaxRate,
  quantityText,
  taxRateText,
} from "./finance";
import { parseSignedMoney } from "./money";

describe("document numbers", () => {
  it("pads to four digits and grows past them", () => {
    expect(documentNumber("INV-", 7)).toBe("INV-0007");
    expect(documentNumber("Q-", 12345)).toBe("Q-12345");
    expect(documentNumber("", 1)).toBe("0001");
  });
});

describe("quantities", () => {
  it("reads whole and decimal quantities as hundredths", () => {
    expect(parseQuantity("2")).toBe(200);
    expect(parseQuantity("1.5")).toBe(150);
    expect(parseQuantity("0.25")).toBe(25);
    expect(parseQuantity("1,200")).toBe(120_000);
  });

  it("refuses zero, negatives, three decimals and words", () => {
    for (const bad of ["0", "0.00", "-1", "1.234", "two", "", "1e3"]) expect(parseQuantity(bad)).toBeNull();
  });

  it("prints without trailing zeros and round-trips", () => {
    expect(quantityText(150)).toBe("1.5");
    expect(quantityText(200)).toBe("2");
    expect(quantityText(25)).toBe("0.25");
    for (const q of [1, 25, 100, 150, 1234]) expect(parseQuantity(quantityText(q))).toBe(q);
  });

  it("turns minutes into hours", () => {
    expect(minutesToQuantity(90)).toBe(150);
    expect(minutesToQuantity(50)).toBe(83);
    expect(minutesToQuantity(0)).toBe(0);
  });
});

describe("tax rates", () => {
  it("reads percentages as basis points", () => {
    expect(parseTaxRate("17.5")).toBe(1750);
    expect(parseTaxRate("20%")).toBe(2000);
    expect(parseTaxRate("0")).toBe(0);
    expect(parseTaxRate("")).toBe(0);
    expect(parseTaxRate("100")).toBe(10_000);
  });

  it("refuses rates above 100, negatives and words", () => {
    for (const bad of ["100.01", "250", "-5", "vat", "5.555"]) expect(parseTaxRate(bad)).toBeNull();
  });

  it("prints back what was typed", () => {
    expect(taxRateText(1750)).toBe("17.5");
    expect(taxRateText(2000)).toBe("20");
    expect(taxRateText(0)).toBe("0");
  });
});

describe("signed money", () => {
  it("allows a minus for discount lines", () => {
    expect(parseSignedMoney("-150")).toBe(-15_000);
    expect(parseSignedMoney("−150.50")).toBe(-15_050);
    expect(parseSignedMoney("85.5")).toBe(8550);
    expect(parseSignedMoney("-0")).toBe(0);
    expect(parseSignedMoney("--5")).toBeNull();
    expect(parseSignedMoney("-")).toBeNull();
  });
});

describe("totals", () => {
  it("rounds each line to a cent", () => {
    expect(lineAmount(150, 8500)).toBe(12_750); // 1.5 hours at 85.00
    expect(lineAmount(83, 9999)).toBe(8299); // 0.83 x 99.99 = 82.9917
    expect(lineAmount(100, -5000)).toBe(-5000);
  });

  it("taxes the subtotal once, so the printed lines add up", () => {
    const totals = computeTotals(
      [
        { quantity: 100, unitPrice: 120_000 },
        { quantity: 750, unitPrice: 8500 },
        { quantity: 100, unitPrice: -10_000 },
      ],
      1750,
    );
    expect(totals.amounts).toEqual([120_000, 63_750, -10_000]);
    expect(totals.subtotal).toBe(173_750);
    expect(totals.taxAmount).toBe(30_406); // 17.5% of 1,737.50 = 304.0625
    expect(totals.total).toBe(204_156);
    expect(totals.amounts.reduce((a, b) => a + b, 0) + totals.taxAmount).toBe(totals.total);
  });

  it("charges no tax on an empty or negative document", () => {
    expect(computeTotals([], 2000)).toEqual({ amounts: [], subtotal: 0, taxAmount: 0, total: 0 });
    expect(computeTotals([{ quantity: 100, unitPrice: -500 }], 2000).taxAmount).toBe(0);
  });
});

describe("parseLines", () => {
  it("reads rows, defaults the quantity to one and ignores blank rows", () => {
    const result = parseLines(["Website design", "", "Hosting, 12 months", ""], ["1", "", "12", "1"], ["4,500", "", "25.50", ""]);
    expect(result).toEqual({
      lines: [
        { description: "Website design", quantity: 100, unitPrice: 450_000 },
        { description: "Hosting, 12 months", quantity: 1200, unitPrice: 2550 },
      ],
    });
  });

  it("says which line is wrong, counting only real lines", () => {
    expect(parseLines(["", "Design"], ["", "0"], ["", "100"])).toEqual({
      error: "Line 1: enter the quantity as a number above zero, for example 1 or 7.5.",
    });
    expect(parseLines(["Design", ""], ["1", "2"], ["100", "50"])).toEqual({ error: "Line 2 needs a description." });
    expect(parseLines(["Design"], ["1"], ["lots"])).toEqual({
      error: "Line 1: enter the price as a number, for example 1200 or 85.50.",
    });
  });

  it("accepts a discount line and a free line", () => {
    expect(parseLines(["Returning client discount", "Favicon"], ["1", "1"], ["-200", ""])).toEqual({
      lines: [
        { description: "Returning client discount", quantity: 100, unitPrice: -20_000 },
        { description: "Favicon", quantity: 100, unitPrice: 0 },
      ],
    });
  });

  it("caps the number of lines", () => {
    const many = Array.from({ length: 101 }, (_, i) => `Line ${i}`);
    expect(parseLines(many, many.map(() => "1"), many.map(() => "1"))).toEqual({ error: "A document can have up to 100 lines." });
  });
});

describe("invoice state", () => {
  const sent = { status: "sent" as const, total: 100_000, amountPaid: 0, dueDate: "2026-12-20" };

  it("is worked out from payments and the due date", () => {
    expect(invoiceState(sent, "2026-12-08")).toBe("sent");
    expect(invoiceState({ ...sent, amountPaid: 40_000 }, "2026-12-08")).toBe("part_paid");
    expect(invoiceState(sent, "2026-12-20")).toBe("sent"); // due today is not late
    expect(invoiceState(sent, "2026-12-21")).toBe("overdue");
    expect(invoiceState({ ...sent, amountPaid: 40_000 }, "2026-12-21")).toBe("overdue");
  });

  it("never calls a draft, paid or void invoice overdue", () => {
    for (const status of ["draft", "paid", "void"] as const) {
      expect(invoiceState({ ...sent, status }, "2027-06-01")).toBe(status);
    }
  });

  it("owes only what is unpaid on issued invoices", () => {
    expect(balanceDue(sent)).toBe(100_000);
    expect(balanceDue({ ...sent, amountPaid: 40_000 })).toBe(60_000);
    expect(balanceDue({ ...sent, status: "paid", amountPaid: 100_000 })).toBe(0);
    expect(balanceDue({ ...sent, status: "draft" })).toBe(0);
    expect(balanceDue({ ...sent, status: "void" })).toBe(0);
  });
});

describe("ageing", () => {
  it("counts days across months and years", () => {
    expect(daysBetween("2026-12-08", "2026-12-08")).toBe(0);
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysBetween("2026-02-28", "2026-03-01")).toBe(1);
    expect(daysBetween("2026-12-08", "2026-11-08")).toBe(-30);
  });

  it("puts each boundary day in the right bucket", () => {
    const today = "2026-12-08";
    expect(agingBucket(null, today)).toBe("current");
    expect(agingBucket("2026-12-08", today)).toBe("current");
    expect(agingBucket("2026-12-07", today)).toBe("d1_30");
    expect(agingBucket("2026-11-08", today)).toBe("d1_30");
    expect(agingBucket("2026-11-07", today)).toBe("d31_60");
    expect(agingBucket("2026-10-09", today)).toBe("d31_60");
    expect(agingBucket("2026-10-08", today)).toBe("d61_90");
    expect(agingBucket("2026-09-09", today)).toBe("d61_90");
    expect(agingBucket("2026-09-08", today)).toBe("d90_plus");
  });

  it("groups balances by client and keeps the totals consistent", () => {
    const { rows, totals } = ageReceivables(
      [
        { clientId: "a", clientName: "Maple", balance: 50_000, dueDate: "2026-12-20" },
        { clientId: "a", clientName: "Maple", balance: 30_000, dueDate: "2026-11-20" },
        { clientId: "b", clientName: "Harbor", balance: 200_000, dueDate: "2026-08-01" },
        { clientId: "c", clientName: "Paid up", balance: 0, dueDate: "2026-01-01" },
      ],
      "2026-12-08",
    );
    expect(rows.map((r) => r.clientName)).toEqual(["Harbor", "Maple"]);
    expect(rows[1]).toMatchObject({ current: 50_000, d1_30: 30_000, total: 80_000 });
    expect(rows[0]).toMatchObject({ d90_plus: 200_000, total: 200_000 });
    expect(totals).toEqual({ current: 50_000, d1_30: 30_000, d31_60: 0, d61_90: 0, d90_plus: 200_000, total: 280_000 });
  });
});

describe("monthsEndingAt", () => {
  it("counts back across a year boundary", () => {
    expect(monthsEndingAt("2027-02-14", 4)).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(monthsEndingAt("2026-12-31", 1)).toEqual(["2026-12"]);
  });
});

describe("margin", () => {
  it("is profit as a share of revenue", () => {
    expect(marginPercent(100_000, 60_000)).toBe(40);
    expect(marginPercent(100_000, 130_000)).toBe(-30);
    expect(marginPercent(0, 5000)).toBeNull();
  });
});

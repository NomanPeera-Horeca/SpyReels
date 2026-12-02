import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalizePhone, resetHelpContactForTests, submitHelpRequest, telegramText, VISITOR_REQUESTS_PER_DAY } from "./helpContact";

beforeEach(() => resetHelpContactForTests());

const base = { email: "priya.sharma@gmail.com", phone: "98765 43210", phoneCountry: "IN", message: "My research is stuck at 50%.", transcript: null, appendTo: null };
const person = { userId: 7, name: "Priya", planName: "Free" };

function deps() {
  return { sendEmail: vi.fn(async () => {}), notifyOwner: vi.fn(async () => {}) };
}

describe("phone numbers from any country", () => {
  it("reads local numbers with the picked country, and full numbers on their own", () => {
    expect(normalizePhone("98765 43210", "IN")).toBe("+919876543210");
    expect(normalizePhone("+44 7911 123456", "IN")).toBe("+447911123456");
    expect(normalizePhone("(312) 555-0148", "US")).toBe("+13125550148");
  });
  it("rejects a wrong length", () => {
    expect(normalizePhone("98765 432", "IN")).toBeNull();
  });
});

describe("talk to a person", () => {
  it("emails the inbox and pings the owner with the phone number", async () => {
    const d = deps();
    const r = await submitHelpRequest({ input: base, person, ip: "1.1.1.1", phoneRequired: true, deps: d });
    expect(r.ok).toBe(true);
    expect(d.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ phone: "+919876543210", email: "priya.sharma@gmail.com" }));
    expect(d.notifyOwner.mock.calls[0][0]).toContain("📞 +919876543210");
  });
  it("checks each field", async () => {
    const d = deps();
    expect(await submitHelpRequest({ input: { ...base, email: "priya@gmail" }, person, ip: "x", phoneRequired: true, deps: d })).toMatchObject({ ok: false, reason: "invalid_email" });
    expect(await submitHelpRequest({ input: { ...base, message: "  " }, person, ip: "x", phoneRequired: true, deps: d })).toMatchObject({ ok: false, reason: "empty_message" });
    expect(await submitHelpRequest({ input: { ...base, phone: "98765 432" }, person, ip: "x", phoneRequired: true, deps: d })).toMatchObject({ ok: false, reason: "invalid_phone" });
    expect(await submitHelpRequest({ input: { ...base, phone: null }, person, ip: "x", phoneRequired: true, deps: d })).toMatchObject({ ok: false, reason: "phone_required" });
    expect(await submitHelpRequest({ input: { ...base, phone: null }, person: { userId: null, name: null, planName: null }, ip: "x", phoneRequired: false, deps: d })).toMatchObject({ ok: true });
    expect(d.sendEmail).toHaveBeenCalledTimes(1);
  });
  it("spots the same request sent again, but lets them add details to it", async () => {
    const d = deps();
    const first = await submitHelpRequest({ input: base, person, ip: "x", phoneRequired: true, deps: d });
    const again = await submitHelpRequest({ input: base, person, ip: "x", phoneRequired: true, deps: d });
    expect(again).toMatchObject({ ok: false, reason: "duplicate" });
    const id = first.ok ? first.requestId : "";
    const add = await submitHelpRequest({ input: { ...base, message: "Also it shows an error.", appendTo: id }, person, ip: "x", phoneRequired: true, deps: d });
    expect(add).toEqual({ ok: true, requestId: id, appended: true });
  });
  it("limits website visitors per day", async () => {
    const d = deps();
    const visitor = { userId: null, name: null, planName: null };
    for (let i = 0; i < VISITOR_REQUESTS_PER_DAY; i++) {
      expect((await submitHelpRequest({ input: { ...base, message: `q${i}` }, person: visitor, ip: "9.9.9.9", phoneRequired: false, deps: d })).ok).toBe(true);
    }
    expect(await submitHelpRequest({ input: { ...base, message: "one more" }, person: visitor, ip: "9.9.9.9", phoneRequired: false, deps: d })).toMatchObject({ ok: false, reason: "too_many" });
  });
  it("tells them if sending failed (nothing lost on their side)", async () => {
    const d = { sendEmail: vi.fn(async () => { throw new Error("resend down"); }), notifyOwner: vi.fn(async () => {}) };
    expect(await submitHelpRequest({ input: base, person, ip: "x", phoneRequired: true, deps: d })).toMatchObject({ ok: false, reason: "send_failed" });
    expect(d.notifyOwner).not.toHaveBeenCalled();
  });
  it("Telegram message says who and how to reach them", () => {
    const t = telegramText({ requestId: "#284113", appended: false, person, email: "p@x.com", phone: "+919876543210", message: "Help" });
    expect(t).toContain("🆘 New help request #284113");
    expect(t).toContain("Priya · Free plan");
  });
});

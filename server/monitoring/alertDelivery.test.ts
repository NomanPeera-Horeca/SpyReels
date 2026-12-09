import { afterEach, describe, expect, it, vi } from "vitest";
import { getAlertDeliveryCounts, noteTelegramDelivery, resetAlertDeliveryForTests } from "./alerts";
import { opsTelegramChatId } from "../telegramBot";
import { throwOnResendError } from "../utils/email.ts";

afterEach(() => {
  resetAlertDeliveryForTests();
  vi.restoreAllMocks();
});

describe("alert delivery monitoring", () => {
  it("counts delivered alerts without logging", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    noteTelegramDelivery("startup", "sent", 0);
    expect(getAlertDeliveryCounts()).toEqual({ sent: 1 });
    expect(err).not.toHaveBeenCalled();
  });

  it("logs an undelivered alert once an hour per reason", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    noteTelegramDelivery("a", "no_recipient", 0);
    noteTelegramDelivery("b", "no_recipient", 30 * 60_000);
    noteTelegramDelivery("c", "failed", 30 * 60_000);
    noteTelegramDelivery("d", "no_recipient", 61 * 60_000);
    const lines = err.mock.calls.map(c => String(c[0]));
    expect(lines).toEqual([
      "[ops] alert_undelivered channel=telegram reason=no_recipient kind=a",
      "[ops] alert_undelivered channel=telegram reason=failed kind=c",
      "[ops] alert_undelivered channel=telegram reason=no_recipient kind=d",
    ]);
    expect(getAlertDeliveryCounts()).toEqual({ no_recipient: 3, failed: 1 });
  });
});

describe("ops Telegram chat", () => {
  it("accepts numeric chat ids, including group ids", () => {
    expect(opsTelegramChatId({ TELEGRAM_OPS_CHAT_ID: "123456789" })).toBe("123456789");
    expect(opsTelegramChatId({ TELEGRAM_OPS_CHAT_ID: " -1001234567890 " })).toBe("-1001234567890");
  });
  it("ignores missing or malformed ids", () => {
    expect(opsTelegramChatId({})).toBeNull();
    expect(opsTelegramChatId({ TELEGRAM_OPS_CHAT_ID: "@mychannel" })).toBeNull();
    expect(opsTelegramChatId({ TELEGRAM_OPS_CHAT_ID: "12" })).toBeNull();
  });
});

describe("Resend result check", () => {
  it("throws when Resend reports an error instead of throwing", () => {
    expect(() =>
      throwOnResendError({ data: null, error: { message: "API key is invalid", name: "validation_error" } } as never)
    ).toThrow("Resend rejected the email: API key is invalid");
  });
  it("passes a successful send through", () => {
    const ok = { data: { id: "e1" }, error: null } as never;
    expect(throwOnResendError(ok)).toBe(ok);
  });
});

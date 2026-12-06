export const OWNER_CHANNELS = ["dashboard", "telegram_bridge"] as const;
export type OwnerChannel = (typeof OWNER_CHANNELS)[number];

export type OwnerAuthorization = {
  userId: number;
  channel: OwnerChannel;
  scope: "owner";
  telegramIsBridgeOnly: boolean;
};

export function ownerAuthorization(userId: number, channel: OwnerChannel): OwnerAuthorization {
  if (!Number.isSafeInteger(userId) || userId < 1) throw new Error("Owner authorization requires a valid authenticated owner.");
  return { userId, channel, scope: "owner", telegramIsBridgeOnly: channel === "telegram_bridge" };
}

export function assertSameOwner(left: OwnerAuthorization, right: OwnerAuthorization): void {
  if (left.userId !== right.userId || left.scope !== "owner" || right.scope !== "owner") {
    throw new Error("Dashboard and Telegram actions must resolve to the same authenticated owner.");
  }
}

export function ownerChannelDescription(channel: OwnerChannel): string {
  return channel === "telegram_bridge"
    ? "Telegram is an owner-authenticated communication bridge; it does not create a second identity or authorization scope."
    : "The dashboard is the owner-authenticated local control surface.";
}

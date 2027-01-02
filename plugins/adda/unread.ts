import { arr, bool, int, obj, type Static } from "@earendil-works/pi-roam/v1";
export const Root = obj({ root: int({ min: 1 }) });
export const Follow = obj({ root: int({ min: 1 }), active: bool() });
// Reply 0 is the post itself. Reply IDs are channel-wide, not positions.
export const Address = obj({ root: int({ min: 1 }), reply: int({ min: 0 }) });
export type Address = Static<typeof Address>;
export const Notice = obj({ root: int(), reply: int(), mention: bool() });
export type Notice = Static<typeof Notice>;
export const Cursor = obj({ through: int() });
export const batch = 50;
export const Seen = arr(Address, { max: batch });

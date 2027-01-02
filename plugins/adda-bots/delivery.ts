import { lit, type Static, union } from "@earendil-works/pi-roam/v1";

// Status never includes a provider answer or a reusable publication key.
export const Delivery = union([lit("ready"), lit("sending"), lit("post"), lit("renew"), lit("again"), lit("posted")]);
export type Delivery = Static<typeof Delivery>;

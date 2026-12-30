import { defineFacet } from "@earendil-works/pi-roam/v1";
import { managementPage } from "../../lib/management-page.ts";
import { Page } from "./contract.ts";
export default defineFacet((_host, self) => managementPage(self, Page, "Skill library"));

import assert from "node:assert/strict";
import { it } from "node:test";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { agentPrefix } from "../paths.ts";

const place = (name: string, present = true) => ({ name, present, kind: "place" });
const session = (name: string) => ({ ...place(name), kind: SessionWorkspace.name });
const root = place("Root");
const project = place("pi-jama");
const lead = session("Lead");

it("distinguishes same-named agents by project without changing their names", () => {
	assert.equal(agentPrefix([root, project, lead]) + lead.name, "pi-jama / Lead");
	assert.equal(agentPrefix([root, place("Field notes"), lead]) + lead.name, "Field notes / Lead");
	assert.equal(lead.name, "Lead");
});
it("keeps every visible ancestor, including repeated names, but no inert places", () => {
	const path = [root, project, place("Release"), place("Private", false), lead, session("Lead"), session("Reviewer")];
	assert.equal(agentPrefix(path), "pi-jama / Release / Lead / Lead / ");
	assert.equal(agentPrefix([root, place("Private", false), lead]), "");
	assert.equal(agentPrefix([root, project, { ...lead, present: false }]), "");
});
it("handles a missing conversation without treating an unrelated target as the asker", () => {
	assert.equal(agentPrefix([root, project, lead], "Lead's agent"), "pi-jama / ");
	assert.equal(agentPrefix([root, project, lead], "Reviewer's agent"), "");
	assert.equal(agentPrefix([root, project, place("Lead")], "Lead's agent"), "");
	assert.equal(agentPrefix([]), "");
	assert.equal(agentPrefix([root, lead]), "");
});

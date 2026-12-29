import assert from "node:assert/strict";
import { it } from "node:test";
import { skillsIndex, workMessages } from "../worker/context.ts";

it("indexes ordinary skills on demand without removing required instructions", () => {
	const skill = (name: string, description: string) =>
		`<skill><name>${name}</name><description>${description}</description><location>/${name}/SKILL.md</location></skill>`;
	const index = skillsIndex(
		`<available_skills>${skill("tdd", "Test driven development")}${skill("unslop", "Must always apply")}${skill("bb-cli", "BB commands")}</available_skills>`,
	);
	assert.match(index, /tdd: \/tdd\/SKILL.md/);
	assert.match(index, /Must always apply/);
	assert.doesNotMatch(index, /bb-cli|Test driven development/);
	assert.equal(skillsIndex("custom instructions"), "custom instructions");
});

it("only trims paired planning tools before a board assignment", () => {
	const input = (text: string) => ({
		role: "user" as const,
		timestamp: 1,
		content: [
			{ type: "text" as const, text: '<sender kind="plugin" plugin="kavii.board"/>' },
			{ type: "text" as const, text },
		],
	});
	const call = { role: "assistant", content: [{ type: "toolCall", id: "plan" }] } as const;
	const result = { role: "toolResult", toolCallId: "plan" };
	const note = input("Review available");
	const start = input("You are the agent for this subtask. Do what it asks.");
	const plan = [note, call, result];
	assert.deepEqual(workMessages(plan as never), plan);
	const decision = {
		role: "assistant",
		content: [
			{ type: "text", text: "Keep the existing schema." },
			{ type: "toolCall", id: "keep" },
		],
	};
	const rest = [decision, { role: "toolResult", toolCallId: "keep" }, start, call, result];
	assert.deepEqual(workMessages([...plan, ...rest] as never), [note, ...rest]);
});

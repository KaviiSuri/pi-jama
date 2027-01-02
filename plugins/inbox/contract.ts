// A question as this setup wants it: one line, a few options, one of them recommended, the rest folded. The limits are
// the schema's, so no prompt has to be obeyed for them.
import { arr, described, int, obj, opt, participant, type Static, str } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { DocumentId } from "@earendil-works/pi-roam/v1/markdown-documents";
import { messages } from "./messages.ts";
import { inboxPlugin } from "./plugin.ts";

export const Artifact = obj({
	document: described(DocumentId, "ID of a readable Pi Markdown document. Never a URL or file path."),
	evidence: str({ min: 1, max: 1000 }),
	test: opt(obj({ steps: arr(str({ min: 1, max: 240 }), { min: 1, max: 8 }), expected: str({ min: 1, max: 500 }) })),
});
export type Artifact = Static<typeof Artifact>;
const askV1 = {
	question: described(
		str({ min: 1, max: 160 }),
		"One line that can be answered without reading anything else. Don't list the options in it. At most 160 characters.",
	),
	options: opt(
		described(
			arr(str({ min: 1, max: 60 }), { min: 2, max: 4 }),
			"The 2 to 4 answers, each a button of a few words, at most 60 characters. Leave out for a written reply.",
		),
	),
	recommended: opt(
		described(int({ min: 0, max: 3 }), "Which option you would take, counted from 0. Required with `options`."),
	),
	because: opt(described(str({ max: 140 }), "Why you would take it, in one short sentence. At most 140 characters.")),
	more: opt(
		described(
			str({ max: 3_000 }),
			"Background in Markdown, folded away. Never the options again. At most 3000 characters.",
		),
	),
};
export const AskInputV1 = obj(askV1);
export const AskFields = {
	artifact: opt(
		described(
			Artifact,
			"For a decision or physical test, link the document and evidence here. Include test steps and expected result for observations. The reply is not code approval.",
		),
	),
	...askV1,
};
export const AskInput = obj(AskFields);
export type AskInput = Static<typeof AskInput>;
export const AskAnswer = obj({ text: str({ min: 1, max: 4_000 }) });

/** What is wrong with a question beyond its lengths; `undefined`: nothing. */
export function faultOf({ artifact, question, options = [], recommended, more = "" }: AskInput): string | undefined {
	if (artifact) {
		if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(artifact.document)) return "Use a Pi document ID.";
		if (
			!artifact.evidence.trim() ||
			(artifact.test && (!artifact.test.expected.trim() || artifact.test.steps.some((step) => !step.trim())))
		)
			return "Provide non-empty evidence, steps and expected result.";
	}
	if (question.includes("\n")) return "The question has to fit one line. Put the rest in `more`.";
	const same = (text: string) => text.trim().toLowerCase();
	if (new Set(options.map(same)).size !== options.length) return "Two options say the same.";
	if (options.length > 0 && recommended === undefined) return "Say which option you recommend (`recommended`).";
	if (recommended !== undefined && recommended >= options.length) return "`recommended` names no option.";
	const said = (text: string) => options.filter((option) => same(text).includes(same(option))).length;
	if (options.length > 1 && said(question) === options.length)
		return "The question lists the options again. The buttons say them.";
	const lines = more.split("\n").filter((line) => /^\s*([-*]|\d+[.)])\s/.test(line));
	if (
		options.length > 1 &&
		options.every((option) =>
			lines.some((line) =>
				same(line)
					.replace(/^\s*([-*]|\d+[.)])\s*[*_`]*/, "")
					.startsWith(same(option)),
			),
		)
	)
		return "`more` lists the options again. Say there only what the buttons don't.";
	return undefined;
}

/** An agent's question to the people of its session. Its answer comes back into the conversation. */
export const Ask = inboxPlugin.request("ask", {
	version: 2,
	migrate: { input: (old) => old as AskInput, answer: (old) => old as Static<typeof AskAnswer> },
	input: AskInput,
	answer: AskAnswer,
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	// Pi Roam would only say that it was answered, not what: the plugin delivers the words (`answers.ts`).
	notice: false,
	title: messages.message("question"),
	describe: ({ question }) => question,
});

export const SWITCHES = ["ask", "clarify"] as const;

/** The tool set: one in Pi, which a place can switch off. */
export const AskTools = inboxPlugin.thing("tools", toolSwitches(SWITCHES, "Asking people"));

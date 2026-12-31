import { madeBy } from "../../vendor/pulls/made.ts";
import { keyOf, pullsIn } from "../../vendor/pulls/refs.ts";

/** A branch lookup, a pasted link and ambiguous multi-PR output are not creation events. */
export function created(call: Parameters<typeof madeBy>[0], result: Parameters<typeof madeBy>[1]) {
	if (result.isError) return;
	const refs = madeBy(call, result);
	if (refs.length !== 1) return;
	const ref = refs[0]!;
	// A create tool can also return a description containing links to unrelated PRs.
	if (
		/create_?pull_?request/i.test(call.name) &&
		pullsIn(JSON.stringify(result.output)).some((other) => keyOf(other) !== keyOf(ref))
	)
		return;

	return { ref, key: `inspect:${keyOf(ref)}` };
}

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { Components, componentOf, plugin, useComponent } from "@earendil-works/pi-roam/v1/web";
import { AnswerFoot, type AnswerFootProps } from "@earendil-works/pi-roam/v1/web/transcript";

// Pi keeps only one replacement. Compose the two optional contributions here so
// turning either plugin off leaves the other and Pi's own controls intact.
const InlineFoot = plugin("oddship.genui").component<AnswerFootProps>("inline-foot");
const ReadAction = plugin("badlogic.voice").component<{ markdown: string }>("read-answer");

function AnswerActions(props: AnswerFootProps) {
	const Foot = useComponent(InlineFoot) ?? props.BuiltIn;
	return (
		<Foot
			{...props}
			quoteButton={
				<>
					{props.quoteButton}
					<ReadAction key={props.answer.key} markdown={props.answer.markdown} />
				</>
			}
		/>
	);
}

export default defineFacet((_host, self) => {
	self.contribute(Components, [componentOf(AnswerFoot, AnswerActions, { replaces: true })]);
});

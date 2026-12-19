import { ModelPicker } from "./ModelPicker";
import { ThinkToggle } from "./ThinkToggle";
import { ToolsMenu } from "./ToolsMenu";

/** The composer's action row, beside the attach button: model, tools and thinking. */
export function ComposerControls() {
  return (
    <>
      <ModelPicker />
      <ToolsMenu />
      <ThinkToggle />
    </>
  );
}

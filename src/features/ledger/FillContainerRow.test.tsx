import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { FillContainerRow } from "./FillContainerRow";

interface ButtonProps {
  onClick?: () => void;
  "aria-label"?: string;
  children?: ReactNode;
}

function findButton(node: ReactNode): ReactElement<ButtonProps> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButton(child);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<ButtonProps>(node)) return null;
  if (typeof node.props.onClick === "function") return node;
  return findButton(node.props.children);
}

describe("FillContainerRow", () => {
  it("renders '+$340.27 (Fill Remaining)' with tabular mono amount and fills exact cents on click", () => {
    const onFill = vi.fn();
    const element = (
      <FillContainerRow
        target={{ containerName: "Emergency Fund", needed: 34027 }}
        onFill={onFill}
      />
    );
    const html = renderToStaticMarkup(element);

    expect(html).toContain('class="tnum font-mono">+$340.27</span> (Fill Remaining)');

    const tree = FillContainerRow({
      target: { containerName: "Emergency Fund", needed: 34027 },
      onFill,
    });
    const button = findButton(tree);
    expect(button).not.toBeNull();
    button!.props.onClick!();
    expect(onFill).toHaveBeenCalledWith("340.27");
  });
});

import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { FilterBar, type Facet } from "./FilterBar";

vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  PopoverTrigger: ({
    children,
    className,
  }: {
    children: React.ReactNode;
    className?: string;
  }) => <button className={className}>{children}</button>,
  PopoverContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

function renderFacet(facet: Facet): string {
  return renderToStaticMarkup(
    <FilterBar
      search=""
      onSearch={() => {}}
      facets={[facet]}
      activeCount={facet.selected.length}
      onClear={() => {}}
    />,
  );
}

describe("FilterBar paused facet header", () => {
  it("defaults to 'None under this <filter>' when pausedLabel is omitted", () => {
    const categoryHtml = renderFacet({
      id: "category",
      label: "Category",
      options: [{ value: "groceries", label: "Groceries" }],
      pausedOptions: [{ value: "salary", label: "Salary" }],
      selected: ["salary"],
      onChange: () => {},
    });
    expect(categoryHtml).toContain("None under this category");
    expect(categoryHtml).not.toContain("Paused · other type");

    const walletHtml = renderFacet({
      id: "container",
      label: "Wallet",
      options: [{ value: "checking", label: "Checking" }],
      pausedOptions: [{ value: "savings", label: "Savings" }],
      selected: ["savings"],
      onChange: () => {},
    });
    expect(walletHtml).toContain("None under this wallet");
  });

  it("allows an explicit pausedLabel override", () => {
    const html = renderFacet({
      id: "category",
      label: "Category",
      options: [],
      pausedOptions: [{ value: "salary", label: "Salary" }],
      pausedLabel: "Custom paused header",
      selected: ["salary"],
      onChange: () => {},
    });
    expect(html).toContain("Custom paused header");
  });
});

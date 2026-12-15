import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import Header from "@/components/Header";

const route = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));

function headerAt(pathname: string) {
  route.pathname = pathname;
  return renderToStaticMarkup(createElement(Header));
}

it("matches the regenerated /index header to the homepage without adding a spacer", () => {
  const home = headerAt("/");
  expect(home).toContain('aria-current="page"');
  expect(home).not.toContain("</header><div");
  expect(headerAt("/index")).toBe(home);
  expect(headerAt("/records")).toContain("</header><div");
});

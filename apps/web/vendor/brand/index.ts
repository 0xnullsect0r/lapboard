// packages/brand: the shared design base of every site. Copied into each app by sync.mjs.
export * from "./projects";
export { CrossNav } from "./components/cross-nav";
export { Footer } from "./components/footer";
export { LabelRule, Section, NumberedRows, ActionBox, FactsLine, SpecTable, ButtonLink, Chip } from "./components/parts";
export { TesterForm, validateTester, type TesterPlatform } from "./components/tester-form";

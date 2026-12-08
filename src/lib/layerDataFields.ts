import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';
import type { DataFieldValue } from './dataFieldCollector';

// ---------------------------------------------------------------------------
// Layer data fields — for ONE layer, every data field its paint/layout
// branches on, and every literal value it tests that field for.
//
// The expanded layer view (LayerVariants.svelte) renders one bar per value,
// plus a fallback bar with the field unset. Each bar is exactly "this field
// set to this value" and the renderer evaluates the real expression, so this
// module only has to find candidate values — it never decides which values
// render alike. That means duplicate-looking rows (two values in the same
// branch, or a value that lands in the fallback branch, e.g. via "!="), but
// no row can be mislabelled.
//
// Values are harvested from:
//   - ["match", ["get", field], label, out, ...]  — every branch label
//   - ["case", cond, out, ...] where cond is ==, !=, or in on ["get", field],
//     including inside all / any / !
// match/case are found anywhere in an expression (e.g. inside interpolate
// stops). Inputs other than exactly ["get", field] — e.g.
// ["to-string", ["get", field]] — are skipped, same as dataFieldCollector.
// ---------------------------------------------------------------------------

type ExprNode = string | number | boolean | null | ExprNode[] | { [k: string]: unknown };

export interface LayerDataField {
	field: string;
	/** Every value the layer tests the field for, in order of first appearance. */
	values: DataFieldValue[];
	/** Where the field is used, e.g. "paint.fill-color (match)" — for display. */
	sources: string[];
}

function isPrimitive(node: unknown): node is DataFieldValue {
	return typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean';
}

function getField(node: ExprNode): string | null {
	if (Array.isArray(node) && node[0] === 'get' && typeof node[1] === 'string') return node[1];
	return null;
}

type Collected = Map<string, { values: DataFieldValue[]; sources: string[] }>;

function add(out: Collected, field: string, value: unknown, source: string) {
	if (!out.has(field)) out.set(field, { values: [], sources: [] });
	const entry = out.get(field)!;
	if (isPrimitive(value) && !entry.values.includes(value)) entry.values.push(value);
	if (!entry.sources.includes(source)) entry.sources.push(source);
}

function harvestMatch(node: ExprNode[], property: string, out: Collected) {
	const field = getField(node[1]);
	if (field === null) return;
	// ["match", input, label1, output1, label2, output2, ..., fallback]
	for (let i = 2; i < node.length - 1; i += 2) {
		const label = node[i];
		for (const l of Array.isArray(label) ? label : [label]) {
			add(out, field, l, `${property} (match)`);
		}
	}
}

function harvestCondition(cond: ExprNode, source: string, out: Collected) {
	if (!Array.isArray(cond)) return;
	const [op, ...args] = cond;

	if (op === '==' || op === '!=') {
		const [a, b] = args;
		const fieldA = getField(a);
		const field = fieldA ?? getField(b);
		if (field !== null) add(out, field, fieldA !== null ? b : a, source);
		return;
	}

	if (op === 'in') {
		const field = getField(args[0]);
		if (field === null) return;
		// Legacy variadic ["in", ["get", f], v1, v2, ...] or modern
		// ["in", ["get", f], ["literal", [...]]].
		let values = args.slice(1);
		if (values.length === 1 && Array.isArray(values[0])) {
			const inner = values[0];
			values = inner[0] === 'literal' ? (inner[1] as ExprNode[]) : inner;
		}
		for (const v of values) add(out, field, v, source);
		return;
	}

	if (op === 'all' || op === 'any') {
		for (const sub of args) harvestCondition(sub, source, out);
		return;
	}

	if (op === '!') harvestCondition(args[0], source, out);
}

function harvestCase(node: ExprNode[], property: string, out: Collected) {
	// ["case", cond1, output1, cond2, output2, ..., fallback]
	for (let i = 1; i < node.length - 1; i += 2) {
		harvestCondition(node[i], `${property} (case)`, out);
	}
}

function walk(node: ExprNode, property: string, out: Collected) {
	if (!Array.isArray(node)) return;
	if (node[0] === 'match') harvestMatch(node, property, out);
	else if (node[0] === 'case') harvestCase(node, property, out);
	for (const child of node) walk(child as ExprNode, property, out);
}

/** Every data field the layer branches on, with every value it tests for. */
export function analyzeLayerDataFields(layer: LayerSpecification): LayerDataField[] {
	const out: Collected = new Map();
	const { paint, layout } = layer as {
		paint?: Record<string, ExprNode>;
		layout?: Record<string, ExprNode>;
	};

	for (const [key, value] of Object.entries(paint ?? {})) walk(value, `paint.${key}`, out);
	for (const [key, value] of Object.entries(layout ?? {})) walk(value, `layout.${key}`, out);

	return [...out.entries()]
		.map(([field, { values, sources }]) => ({ field, values, sources }))
		.filter((f) => f.values.length > 0);
}

/** Ids of the layers that branch on at least one data field (i.e. can expand). */
export function expandableLayerIds(style: StyleSpecification): Set<string> {
	return new Set(
		style.layers.filter((l) => analyzeLayerDataFields(l).length > 0).map((l) => l.id)
	);
}

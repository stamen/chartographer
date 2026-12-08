<script lang="ts">
	import type { RenderQueue } from '$lib/renderer';
	import type { DataFieldValue } from '$lib/dataFieldCollector';
	import { styleStore } from '$lib/styleStore.svelte';
	import { analyzeLayerDataFields } from '$lib/layerDataFields';
	import { buildFillGeoJSON, buildLineGeoJSON, buildSymbolGeoJSON } from '$lib/geojson';
	import LayerBar from './LayerBar.svelte';

	// ---------------------------------------------------------------------------
	// Expanded view of one layer: pick one data field the layer branches on,
	// and see one bar per value the layer tests it for (see
	// layerDataFields.ts), plus a fallback bar with the field unset. Each bar
	// is just that value set on the features — the renderer evaluates the
	// real expression. Every other field stays at the page's data config.
	// Some bars can look identical (values in the same branch, or one that
	// lands in the fallback branch); that's accurate, just redundant.
	//
	// Rendered at priority, so expanding a layer doesn't wait behind every
	// other bar on the page.
	// ---------------------------------------------------------------------------

	let {
		layerId,
		layerType,
		paint,
		layout = {},
		height,
		glyphs,
		sprite,
		mapWidth,
		queue
	}: {
		layerId: string;
		layerType: 'fill' | 'line' | 'symbol';
		paint: Record<string, unknown>;
		layout?: Record<string, unknown>;
		height: number;
		glyphs?: string;
		sprite?: string;
		mapWidth?: number;
		queue: RenderQueue;
	} = $props();

	const buildGeoJSON = { fill: buildFillGeoJSON, line: buildLineGeoJSON, symbol: buildSymbolGeoJSON };

	// Analyze the style's own layer (not the rewritten paint/layout we
	// render) — branch structure is the same, and this is what the author wrote.
	let fields = $derived.by(() => {
		const layer = styleStore.current?.layers.find((l) => l.id === layerId);
		return layer ? analyzeLayerDataFields(layer) : [];
	});

	let selectedField = $state<string | null>(null);
	let field = $derived(fields.find((f) => f.field === selectedField) ?? fields[0]);

	let baseConfig = $derived(styleStore.dataConfig[layerType] ?? {});

	interface Row {
		key: string;
		label: string;
		config: Record<string, DataFieldValue>;
	}

	let rows = $derived.by((): Row[] => {
		if (!field) return [];
		const current = baseConfig[field.field];
		// Labels say what's set on the features, not which branch it lands
		// in — with != / ! those can read as opposites.
		const valueRows = field.values.map((value) => ({
			key: JSON.stringify(value),
			label: `${field.field} = ${JSON.stringify(value)}` + (value === current ? ' ●' : ''),
			config: { ...baseConfig, [field.field]: value }
		}));
		// Field unset — the expression's fallback.
		const { [field.field]: _, ...withoutField } = baseConfig;
		return [
			...valueRows,
			{
				key: '__fallback__',
				label: `${field.field} unset (fallback)` + (current === undefined ? ' ●' : ''),
				config: withoutField
			}
		];
	});
</script>

<div class="variants">
	{#if fields.length > 0}
		<div class="fields" role="tablist" aria-label="Data field">
			{#each fields as f (f.field)}
				<button
					role="tab"
					aria-selected={f === field}
					class:selected={f === field}
					title={f.sources.join('\n')}
					onclick={() => (selectedField = f.field)}
				>
					{f.field}
					<span class="count">{f.values.length + 1}</span>
				</button>
			{/each}
		</div>

		{#each rows as row (row.key)}
			<LayerBar
				layerId="{layerId}--{field.field}--{row.key}"
				label={row.label}
				indent
				{layerType}
				{paint}
				{layout}
				geojson={buildGeoJSON[layerType](row.config)}
				{height}
				{glyphs}
				{sprite}
				{mapWidth}
				{queue}
				priority
			/>
		{/each}
	{/if}
</div>

<style lang="scss">
	.variants {
		margin: 4px 0 12px;
		padding: 6px 0;
		border-top: 1px dashed #ddd;
		border-bottom: 1px dashed #ddd;
	}

	.fields {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin: 0 0 6px 16px;
		// Stays visible when the symbols page scrolls horizontally.
		position: sticky;
		left: 16px;

		button {
			font-family: monospace;
			font-size: 11px;
			border: 1px solid #d0d0d0;
			background: #fff;
			color: #444;
			border-radius: 10px;
			padding: 1px 8px;
			cursor: pointer;

			&:hover {
				border-color: #4a6cf7;
			}

			&.selected {
				border-color: #4a6cf7;
				background: #eef1fe;
				color: #2a46c7;
			}

			.count {
				color: #999;
				margin-left: 2px;
			}
		}
	}
</style>

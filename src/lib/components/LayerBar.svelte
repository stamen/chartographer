<script lang="ts">
	import type { FeatureCollection } from 'geojson';
	import type { RenderQueue } from '$lib/renderer';
	import { getCachedRender, setCachedRender, renderCacheKey } from '$lib/renderCache';
	import { styleStore } from '$lib/styleStore.svelte';

	let {
		layerId,
		layerType,
		paint,
		layout = {},
		geojson,
		height = 50,
		glyphs,
		sprite,
		mapWidth,
		label = layerId,
		queue,
		priority = false,
		expanded,
		onLabelClick,
		indent = false
	}: {
		layerId: string;
		layerType: 'fill' | 'line' | 'symbol';
		paint: Record<string, unknown>;
		layout?: Record<string, unknown>;
		geojson: FeatureCollection;
		height?: number;
		glyphs?: string;
		sprite?: string;
		// Fixed render width in px, overriding the default flex:1 (fill to
		// container) sizing — only the symbols page uses this, for a fixed
		// scrollable width instead of a viewport-relative one.
		mapWidth?: number;
		label?: string;
		queue: RenderQueue;
		// Render ahead of normal bars (see RenderQueue.enqueue).
		priority?: boolean;
		// When onLabelClick is set, the label becomes a toggle button with a
		// caret reflecting `expanded` (see LayerVariants.svelte).
		expanded?: boolean;
		onLabelClick?: () => void;
		// Visually nests the label under a parent bar (variant rows).
		indent?: boolean;
	} = $props();

	let container = $state<HTMLDivElement | undefined>(undefined);
	let dataUrl = $state<string | null>(null);
	let renderError = $state<string | null>(null);

	// Tracks the most recently started render so a slower, superseded
	// enqueue() (e.g. from rapid back-to-back data config changes) can't
	// overwrite a newer result once it finally resolves.
	let renderGeneration = 0;

	// Re-renders whenever geojson changes — not just once on mount — since
	// applying a new data config produces a new geojson reference.
	$effect(() => {
		const currentGeojson = geojson;
		const generation = ++renderGeneration;
		const width = container?.clientWidth || 800;
		const renderer = styleStore.renderer;
		const accessToken = styleStore.mapboxToken;

		const cacheKey = renderCacheKey({
			layerType,
			paint,
			layout,
			geojson: currentGeojson,
			glyphs,
			sprite,
			renderer,
			width,
			height
		});

		const cached = getCachedRender(cacheKey);
		if (cached) {
			dataUrl = cached;
			renderError = null;
			return;
		}

		dataUrl = null;
		renderError = null;

		queue
			.enqueue({
				layerId,
				layerType,
				paint,
				layout,
				geojson: currentGeojson,
				glyphs,
				sprite,
				renderer,
				accessToken,
				width,
				height
			}, priority)
			.then((url) => {
				setCachedRender(cacheKey, url);
				if (generation !== renderGeneration) return;
				dataUrl = url;
			})
			.catch((err) => {
				if (generation !== renderGeneration) return;
				renderError = String(err);
			});
	});
</script>

<div class="layer-bar" style="--bar-height: {height}px">
	{#if onLabelClick}
		<button class="label toggle" title={label} onclick={onLabelClick} aria-expanded={expanded}>
			<span class="caret">{expanded ? '▾' : '▸'}</span>
			<span class="text">{label}</span>
		</button>
	{:else}
		<!-- expanded is set (but no click handler) on pages with expandable
		     layers — keep the caret's space so names line up. -->
		<div class="label" class:indent class:caret-space={expanded !== undefined} title={label}>
			<span class="text">{label}</span>
		</div>
	{/if}

	<div
		class="map-container"
		class:fixed-width={mapWidth !== undefined}
		style={mapWidth !== undefined ? `width: ${mapWidth}px;` : ''}
		bind:this={container}
	>
		{#if dataUrl}
			<img src={dataUrl} alt="" width={container?.clientWidth} {height} />
		{:else if renderError}
			<span class="map-error" title={renderError}>⚠ render error</span>
		{:else}
			<span class="loading"></span>
		{/if}
	</div>
</div>

<style lang="scss">
	.layer-bar {
		display: flex;
		align-items: stretch;
		height: var(--bar-height);
		margin-bottom: 2px;
		gap: 12px;
	}

	.label {
		width: 220px;
		flex-shrink: 0;
		font-family: monospace;
		font-size: 11px;
		color: #555;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		display: flex;
		align-items: center;
		// Stays pinned to the viewport's left edge when an ancestor scrolls
		// horizontally (the symbols page) — a no-op elsewhere, since sticky
		// positioning only has an effect inside a scrolling container.
		// The opaque background keeps scrolled-past content from bleeding
		// through underneath it.
		position: sticky;
		left: 0;
		z-index: 2;
		background: #fff;

		.text {
			overflow: hidden;
			text-overflow: ellipsis;
		}

		&.caret-space {
			padding-left: 14px;
			box-sizing: border-box;
		}

		&.indent {
			padding-left: 16px;
			box-sizing: border-box;
			color: #777;
		}
	}

	.toggle {
		border: none;
		padding: 0;
		margin: 0;
		text-align: left;
		cursor: pointer;
		gap: 4px;

		.caret {
			flex-shrink: 0;
			width: 10px;
			color: #999;
		}

		&:hover {
			color: #4a6cf7;

			.caret {
				color: #4a6cf7;
			}
		}
	}

	.map-container {
		flex: 1;
		height: var(--bar-height);
		overflow: hidden;
		border-radius: 2px;
		position: relative;
		// Transparent so the shared BackgroundSwatch behind the whole bar
		// list shows through wherever this bar's own render doesn't cover
		// (there's no per-bar backdrop layer anymore — see renderer.ts).
		background: transparent;

		&.fixed-width {
			flex: none;
		}

		img {
			display: block;
			width: 100%;
			height: 100%;
			object-fit: fill;
		}
	}

	.map-error {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 10px;
		color: #c0392b;
		background: rgba(255, 255, 255, 0.8);
	}

	.loading {
		position: absolute;
		inset: 0;
		background: repeating-linear-gradient(
			90deg,
			#e0e0e0 0px,
			#e8e8e8 20px,
			#e0e0e0 40px
		);
		opacity: 0.6;
		animation: shimmer 1.2s infinite linear;
		background-size: 200% 100%;
	}

	@keyframes shimmer {
		0% { background-position: 200% 0; }
		100% { background-position: -200% 0; }
	}
</style>

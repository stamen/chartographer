<script lang="ts">
	import { styleStore } from '$lib/styleStore.svelte';
	import StyleDropzone from '$lib/components/StyleDropzone.svelte';
	import MapboxTokenPrompt from '$lib/components/MapboxTokenPrompt.svelte';
	import { afterNavigate, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import type { RendererKind } from '$lib/styleValidation';
	// MapLibre's default CSS must be loaded once globally so its canvas and
	// popup styles are available to every LayerBar instance on the page.
	import 'maplibre-gl/dist/maplibre-gl.css';

	let { children } = $props();

	// Derived bool — drives whether we show the app shell or the drop-zone overlay.
	let hasStyle = $derived(styleStore.current !== null);

	// Keep the Mapbox token mirrored in the URL hash (#token=…). Plain nav
	// links drop the hash, so it's re-applied after every navigation too.
	// replaceState() can't be called before the router has initialized —
	// the first afterNavigate marks that point.
	let routerReady = $state(false);

	function syncTokenHash() {
		const token = styleStore.mapboxToken;
		const hash = token ? `#token=${encodeURIComponent(token)}` : '';
		if (location.hash === hash) return;
		replaceState(`${location.pathname}${location.search}${hash}`, page.state);
	}

	afterNavigate(() => {
		routerReady = true;
		syncTokenHash();
	});

	$effect(() => {
		void styleStore.mapboxToken;
		if (routerReady) syncTokenHash();
	});
</script>

<svelte:head>
	<title>Chartographer</title>
</svelte:head>

{#if hasStyle && styleStore.phase === 'needs-token'}
	<!-- ── Mapbox style with no token yet — nothing renders until one is entered ── -->
	<MapboxTokenPrompt />
{:else if hasStyle}
	<!-- ── App shell (shown once a style is loaded) ── -->
	<div class="app">
		<nav>
			<span class="brand">Chartographer</span>
			<a href="/fills">Fills</a>
			<a href="/lines">Lines</a>
			<a href="/symbols">Symbols</a>
			<!-- Defaults to the renderer validation picked; switching reloads the
			     style from scratch in the chosen one. -->
			<select
				class="renderer"
				aria-label="Renderer"
				title="Renderer (auto-detected: {styleStore.detectedRenderer === 'mapbox'
					? 'Mapbox GL'
					: 'MapLibre'})"
				value={styleStore.renderer}
				onchange={(e) =>
					styleStore.setRenderer((e.currentTarget as HTMLSelectElement).value as RendererKind)}
			>
				<option value="maplibre">MapLibre</option>
				<option value="mapbox">Mapbox GL</option>
			</select>
			<!-- Unload the style and return to the drop-zone screen -->
			<button class="unload" onclick={() => styleStore.clear()}>✕ Unload style</button>
		</nav>

		<main>
			{#if styleStore.phase === 'checking'}
				<p class="checking">Checking sprite and fonts…</p>
			{:else}
				{#if styleStore.warnings.length > 0}
					<ul class="warnings" role="status">
						{#each styleStore.warnings as warning}
							<li>⚠ {warning}</li>
						{/each}
					</ul>
				{/if}
				{@render children()}
			{/if}
		</main>
	</div>
{:else}
	<!-- ── Full-screen drop zone (shown before any style is loaded) ── -->
	<StyleDropzone />
{/if}

<style lang="scss">
	:global(body) {
		margin: 0;
		font-family:
			system-ui,
			-apple-system,
			sans-serif;
		background: #fff;
		color: #111;
	}

	// Remove MapLibre's default attribution control positioning styles
	// that bleed outside our small bar containers.
	:global(.maplibregl-ctrl-attrib) {
		display: none;
	}

	.app {
		display: flex;
		flex-direction: column;
		min-height: 100vh;
	}

	nav {
		display: flex;
		align-items: center;
		gap: 20px;
		padding: 0 16px;
		height: 44px;
		border-bottom: 1px solid #e0e0e0;
		font-size: 13px;
		position: sticky;
		top: 0;
		background: #fff;
		z-index: 10;

		.brand {
			font-weight: 700;
			font-size: 15px;
			margin-right: 8px;
			letter-spacing: -0.01em;
		}

		a {
			color: #333;
			text-decoration: none;

			&:hover {
				color: #4a6cf7;
			}
		}

		.renderer {
			font: inherit;
			font-size: 11px;
			color: #666;
			background: #fff;
			border: 1px solid #e0e0e0;
			border-radius: 10px;
			padding: 1px 4px 1px 8px;
			cursor: pointer;

			&:hover {
				border-color: #4a6cf7;
			}
		}

		.unload {
			margin-left: auto;
			border: none;
			background: none;
			cursor: pointer;
			color: #999;
			font-size: 12px;

			&:hover {
				color: #c0392b;
			}
		}
	}

	main {
		padding: 20px 16px;
		flex: 1;
	}

	.checking {
		color: #666;
		font-size: 13px;
	}

	.warnings {
		list-style: none;
		margin: 0 0 16px;
		padding: 8px 12px;
		background: #fff8e1;
		border: 1px solid #f0d58c;
		border-radius: 4px;
		font-size: 12px;
		color: #6b5200;
		overflow-wrap: anywhere;

		li + li {
			margin-top: 4px;
		}
	}
</style>

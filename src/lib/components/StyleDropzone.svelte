<script lang="ts">
	import { styleStore } from '$lib/styleStore.svelte';
	import { StyleValidationError } from '$lib/styleValidation';

	// ---------------------------------------------------------------------------
	// StyleDropzone
	//
	// Full-screen drop target for loading a Mapbox/Maplibre style JSON file.
	// Also exposes a click-to-browse fallback via a hidden file input.
	// ---------------------------------------------------------------------------

	let isDragging = $state(false);
	let errorMessage = $state<string | null>(null);
	let validationErrors = $state<{ maplibre: string[]; mapbox: string[] } | null>(null);
	const MAX_SHOWN_ERRORS = 5;

	function handleDragOver(e: DragEvent) {
		e.preventDefault();
		isDragging = true;
	}

	function handleDragLeave() {
		isDragging = false;
	}

	async function handleDrop(e: DragEvent) {
		e.preventDefault();
		isDragging = false;
		errorMessage = null;

		const file = e.dataTransfer?.files[0];
		if (file) await loadFile(file);
	}

	async function handleFileInput(e: Event) {
		const file = (e.target as HTMLInputElement).files?.[0];
		if (file) await loadFile(file);
	}

	async function loadFile(file: File) {
		const text = await file.text();
		errorMessage = null;
		validationErrors = null;
		try {
			styleStore.loadFromJSON(text);
		} catch (err) {
			if (err instanceof StyleValidationError) {
				errorMessage = 'This style is not valid for MapLibre or Mapbox.';
				validationErrors = { maplibre: err.maplibreErrors, mapbox: err.mapboxErrors };
				return;
			}
			errorMessage = 'Could not parse that file — make sure it is a valid Mapbox/Maplibre style JSON.';
		}
	}
</script>

<!-- Full-page drop zone overlay -->
<div
	class="dropzone"
	class:dragging={isDragging}
	role="region"
	aria-label="Drop a Mapbox or Maplibre style JSON file here"
	ondragover={handleDragOver}
	ondragleave={handleDragLeave}
	ondrop={handleDrop}
>
	<div class="inner">
		<h1 class="title">Chartographer</h1>
		<p class="subtitle">Drop a MapLibre or Mapbox style JSON to get started</p>

		{#if errorMessage}
			<p class="error">{errorMessage}</p>
		{/if}

		{#if validationErrors}
			<div class="validation-errors">
				{#each [['MapLibre', validationErrors.maplibre], ['Mapbox', validationErrors.mapbox]] as [name, errors]}
					<h3>{name} ({errors.length})</h3>
					<ul>
						{#each (errors as string[]).slice(0, MAX_SHOWN_ERRORS) as error}
							<li>{error}</li>
						{/each}
						{#if errors.length > MAX_SHOWN_ERRORS}
							<li class="more">…and {errors.length - MAX_SHOWN_ERRORS} more</li>
						{/if}
					</ul>
				{/each}
			</div>
		{/if}

		<!-- Hidden file input — the label acts as the visible button -->
		<label class="browse-btn">
			or browse for a file
			<input type="file" accept=".json,application/json" onchange={handleFileInput} />
		</label>
	</div>
</div>

<style lang="scss">
	.dropzone {
		position: fixed;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		background: #fafafa;
		border: 3px dashed #ccc;
		transition:
			background 0.15s,
			border-color 0.15s;
		z-index: 100;

		&.dragging {
			background: #f0f4ff;
			border-color: #4a6cf7;
		}
	}

	.inner {
		text-align: center;
	}

	.title {
		font-size: 2.4rem;
		font-weight: 700;
		margin: 0 0 0.5rem;
		color: #111;
		letter-spacing: -0.02em;
	}

	.subtitle {
		font-size: 1rem;
		color: #666;
		margin: 0 0 1.5rem;
	}

	.error {
		color: #c0392b;
		font-size: 0.9rem;
		margin-bottom: 1rem;
	}

	.validation-errors {
		text-align: left;
		max-width: 560px;
		max-height: 40vh;
		overflow: auto;
		margin: 0 auto 1.5rem;
		padding: 8px 12px;
		background: #fff;
		border: 1px solid #e8c4c0;
		border-radius: 4px;
		font-size: 12px;
		overflow-wrap: anywhere;

		h3 {
			font-size: 12px;
			margin: 8px 0 4px;
		}

		ul {
			margin: 0;
			padding-left: 18px;
			font-family: ui-monospace, monospace;
			color: #444;
		}

		.more {
			list-style: none;
			color: #888;
		}
	}

	.browse-btn {
		cursor: pointer;
		color: #4a6cf7;
		font-size: 0.9rem;
		text-decoration: underline;

		input {
			display: none;
		}
	}
</style>

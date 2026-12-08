<script lang="ts">
	import { styleStore } from '$lib/styleStore.svelte';

	// ---------------------------------------------------------------------------
	// Shown instead of the app when the loaded style validated as a Mapbox
	// style and no access token is known yet (none in the URL hash). Nothing
	// renders until a token is entered.
	// ---------------------------------------------------------------------------

	let token = $state('');

	function submit(e: SubmitEvent) {
		e.preventDefault();
		if (token.trim()) styleStore.setMapboxToken(token);
	}
</script>

<div class="token-prompt">
	<form class="inner" onsubmit={submit}>
		<h1 class="title">Mapbox token required</h1>
		<p class="subtitle">
			{styleStore.detectedRenderer === 'mapbox'
				? "This is a Mapbox style, so it's rendered with Mapbox GL JS, which needs an access token."
				: 'Rendering with Mapbox GL JS needs an access token.'}
		</p>

		<!-- svelte-ignore a11y_autofocus -->
		<input
			type="text"
			placeholder="pk.…"
			bind:value={token}
			autofocus
			spellcheck="false"
			autocomplete="off"
		/>

		{#if styleStore.tokenError}
			<p class="error">{styleStore.tokenError}</p>
		{/if}

		<div class="actions">
			{#if styleStore.detectedRenderer === 'maplibre'}
				<!-- Got here by manually switching renderers — offer the way back. -->
				<button type="button" class="cancel" onclick={() => styleStore.setRenderer('maplibre')}>
					Back to MapLibre
				</button>
			{:else}
				<button type="button" class="cancel" onclick={() => styleStore.clear()}>
					Unload style
				</button>
			{/if}
			<button type="submit" class="submit" disabled={!token.trim()}>Continue</button>
		</div>
	</form>
</div>

<style lang="scss">
	.token-prompt {
		position: fixed;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		background: #fafafa;
		padding: 16px;
	}

	.inner {
		width: 100%;
		max-width: 440px;
		text-align: center;
	}

	.title {
		font-size: 1.6rem;
		font-weight: 700;
		margin: 0 0 0.5rem;
		letter-spacing: -0.02em;
	}

	.subtitle {
		font-size: 0.95rem;
		color: #666;
		margin: 0 0 1.25rem;
	}

	input {
		width: 100%;
		box-sizing: border-box;
		padding: 8px 10px;
		font-family: ui-monospace, monospace;
		font-size: 13px;
		border: 1px solid #d0d0d0;
		border-radius: 4px;

		&:focus {
			outline: 2px solid #4a6cf7;
			outline-offset: -1px;
		}
	}

	.error {
		color: #c0392b;
		font-size: 0.85rem;
		margin: 8px 0 0;
		text-align: left;
	}

	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
		margin-top: 12px;

		button {
			border-radius: 4px;
			padding: 6px 12px;
			font-size: 13px;
			cursor: pointer;
		}

		.cancel {
			border: 1px solid #d0d0d0;
			background: #fff;
			color: #333;
		}

		.submit {
			border: 1px solid #4a6cf7;
			background: #4a6cf7;
			color: #fff;

			&:disabled {
				opacity: 0.5;
				cursor: default;
			}
		}
	}
</style>

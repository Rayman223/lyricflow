<script setup lang="ts">
import { onBeforeUnmount, onMounted, onUpdated, ref } from 'vue'

const props = defineProps<{ label: string; returnFocus?: HTMLElement; fullscreen?: boolean }>()
const emit = defineEmits<{ dismiss: [] }>()
const dialog = ref<HTMLDialogElement>()

function tabStops(element: HTMLDialogElement) {
    return Array.from(
        element.querySelectorAll<HTMLElement>(
            'button, input, select, textarea, a[href], [tabindex]',
        ),
    ).filter(
        (control) =>
            control.tabIndex >= 0 &&
            !control.matches(':disabled') &&
            control.getClientRects().length > 0,
    )
}

onMounted(() => dialog.value?.showModal())
onUpdated(() => {
    const element = dialog.value
    // A conditional action can disappear while it has focus.
    if (element && !element.contains(document.activeElement)) tabStops(element)[0]?.focus()
})
onBeforeUnmount(() => {
    dialog.value?.close()
    if (props.returnFocus?.isConnected) props.returnFocus.focus({ preventScroll: true })
})

function cycleFocus(event: KeyboardEvent) {
    const element = event.currentTarget as HTMLDialogElement
    const controls = tabStops(element)
    const first = controls[0]
    const last = controls.at(-1)
    if (!first || !last) {
        event.preventDefault()
        return
    }

    // The modal keeps the page inert. Wrap at the ends to skip the browser chrome.
    const from = event.shiftKey ? first : last
    const to = event.shiftKey ? last : first
    if (
        document.activeElement === from ||
        !controls.includes(document.activeElement as HTMLElement)
    ) {
        event.preventDefault()
        to.focus()
    }
}
</script>

<template>
    <dialog
        ref="dialog"
        class="modal-shade"
        :class="{ 'modal-fullscreen': fullscreen }"
        :aria-label="label"
        @cancel.prevent="emit('dismiss')"
        @click.self="emit('dismiss')"
        @keydown.esc.stop
        @keydown.tab="cycleFocus"
    >
        <slot v-if="fullscreen" />
        <div v-else class="modal"><slot /></div>
    </dialog>
</template>

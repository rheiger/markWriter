const testClock = import.meta.env.MODE === 'acceptance' &&
  import.meta.env.VITE_MARKWRITER_UPDATE_ACCEPTANCE === '1'
const clockKey = 'markwriter-update-test-now'
const clockEvent = 'markwriter-update-test-clock'
const initialTestTime = 1893456000000

export function updateNow() {
  return testClock ? Number(localStorage.getItem(clockKey) ?? initialTestTime) : Date.now()
}

export function scheduleUpdate(refresh: () => void, deadline: number) {
  if (!testClock) {
    const timer = window.setTimeout(refresh, Math.max(0, deadline - updateNow()))
    return () => window.clearTimeout(timer)
  }
  const wake = () => { if (updateNow() >= deadline) refresh() }
  const storageChanged = (event: StorageEvent) => { if (event.key === clockKey) wake() }
  window.addEventListener(clockEvent, wake)
  window.addEventListener('storage', storageChanged)
  return () => {
    window.removeEventListener(clockEvent, wake)
    window.removeEventListener('storage', storageChanged)
  }
}

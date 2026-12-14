import { createVM, type Invocation, type Answer } from './vm'
import { message } from './types'
let vm: Awaited<ReturnType<typeof createVM>> | undefined
self.onmessage = async (event: MessageEvent<Invocation | Answer>) => {
  try {
    if ('code' in event.data) vm = await createVM(event.data, (msg) => self.postMessage(msg))
    else vm?.reply(event.data)
  } catch (error) {
    self.postMessage({ kind: 'error', value: message(error) })
  }
}

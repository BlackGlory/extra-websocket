import type {
  WebSocket
, Event as OpenEvent
, MessageEvent
, ErrorEvent
, CloseEvent
} from 'ws'
import { SyncDestructor, TypedArray, assert } from '@blackglory/prelude'
import { Queue, Emitter } from '@blackglory/structures'
import { assertNever } from 'assert-never'

export enum BinaryType {
  NodeBuffer
, ArrayBuffer
, Fragments
}

export enum State {
  Closed
, Connecting
, Connected
, Closing
}

enum ReadyState {
  CONNECTING = 0
, OPEN = 1
, CLOSING = 2
, CLOSED = 3
}

type Data =
| string
| ArrayBufferLike
| Buffer
| TypedArray
| DataView

export class ExtraWebSocket extends Emitter<{
  open: [event: OpenEvent]
  message: [event: MessageEvent]
  error: [event: ErrorEvent]
  close: [event: CloseEvent]
}> {
  private instance?: WebSocket
  private binaryType = BinaryType.NodeBuffer
  protected unsentMessages = new Queue<Data>()

  constructor(private createWebSocket: () => WebSocket) {
    super()
  }

  getState(): State {
    if (this.instance) {
      switch (this.instance.readyState) {
        case ReadyState.CONNECTING: return State.Connecting
        case ReadyState.OPEN: return State.Connected
        case ReadyState.CLOSING: return State.Closing
        case ReadyState.CLOSED: return State.Closed
        default: assertNever(this.instance.readyState, 'Unknown state')
      }
    } else {
      return State.Closed
    }
  }

  getBinaryType(): BinaryType {
    return this.binaryType
  }

  setBinaryType(val: BinaryType): void {
    this.binaryType = val

    if (this.instance) {
      switch (val) {
        case BinaryType.NodeBuffer: {
          this.instance.binaryType = 'nodebuffer'

          break
        }
        case BinaryType.ArrayBuffer: {
          this.instance.binaryType = 'arraybuffer'

          break
        }
        case BinaryType.Fragments: {
          this.instance.binaryType = 'fragments'

          break
        }
        default: assertNever(val, 'Unknown binary type')
      }
    }
  }

  connect(signal?: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      signal?.throwIfAborted()
      assert(this.getState() === State.Closed, 'WebSocket is not closed')

      const self = this
      const ws = this.createWebSocket()
      this.instance = ws

      this.setBinaryType(this.binaryType)

      const connectEventListenerDestructor = new SyncDestructor()

      if (signal) {
        signal.addEventListener('abort', abortListener, { once: true })
        connectEventListenerDestructor.defer(() => {
          signal.removeEventListener('abort', abortListener)
        })
      }

      ws.addEventListener('error', errorListener, { once: true })
      connectEventListenerDestructor.defer(() => {
        ws.removeEventListener('error', errorListener)
      })

      ws.addEventListener('open', openListener, { once: true })
      connectEventListenerDestructor.defer(() => {
        ws.removeEventListener('open', openListener)
      })

      const eventForwardingDestructor = new SyncDestructor()

      const openEventForwarder = (event: WebSocket.Event) => {
        this.emit('open', event)
      }
      ws.addEventListener('open', openEventForwarder)
      eventForwardingDestructor.defer(() => {
        ws.removeEventListener('open', openEventForwarder)
      })

      const messageEventForwarder = (event: WebSocket.MessageEvent) => {
        this.emit('message', event)
      }
      ws.addEventListener('message', messageEventForwarder)
      eventForwardingDestructor.defer(() => {
        ws.removeEventListener('message', messageEventForwarder)
      })

      const errorEventForwarder = (event: WebSocket.ErrorEvent) => {
        this.emit('error', event)
      }
      ws.addEventListener('error', errorEventForwarder)
      eventForwardingDestructor.defer(() => {
        ws.removeEventListener('error', errorEventForwarder)
      })

      const closeEventForwarder = (event: WebSocket.CloseEvent) => {
        this.emit('close', event)
      }
      ws.addEventListener('close', closeEventForwarder)
      eventForwardingDestructor.defer(() => {
        ws.removeEventListener('close', closeEventForwarder)
      })

      function abortListener(): void {
        assert(signal)

        connectEventListenerDestructor.execute()
        eventForwardingDestructor.execute()

        ws.close()

        if (self.instance === ws) self.instance = undefined

        reject(signal.reason)
      }

      function errorListener(err: ErrorEvent): void {
        connectEventListenerDestructor.execute()
        eventForwardingDestructor.execute()

        if (self.instance === ws) self.instance = undefined

        reject(err.error)
      }

      function openListener(event: OpenEvent): void {
        connectEventListenerDestructor.execute()

        while (self.unsentMessages.size) {
          const message = self.unsentMessages.dequeue()!
          self.send(message)
        }

        resolve()
      }
    })
  }

  close(code?: number, reason?: string): Promise<void> {
    return new Promise(resolve => {
      const self = this

      const ws = this.instance
      if (!ws) return resolve()

      switch (this.getState()) {
        case State.Closed: {
          resolve()

          break
        }
        case State.Closing: {
          ws.addEventListener('close', closeListener, { once: true })

          break
        }
        default: {
          ws.addEventListener('close', closeListener, { once: true })
          ws.close(code, reason)
        }
      }

      function closeListener(): void {
        if (self.instance === ws) self.instance = undefined

        resolve()
      }
    })
  }

  send(data: Data): void {
    if (this.getState() === State.Connected) {
      assert(this.instance, 'WebSocket is not created')

      this.instance.send(data, err => {
        if (err) this.unsentMessages.enqueue(data)
      })
    } else {
      this.unsentMessages.enqueue(data)
    }
  }

  ping(): void {
    assert(this.instance, 'WebSocket is not created')

    this.instance.ping()
  }
}

import type {
  WebSocket
, Event as OpenEvent
, MessageEvent
, ErrorEvent
, CloseEvent
} from 'ws'
import { SyncDestructor, TypedArray, assert, pass } from '@blackglory/prelude'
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
        signal.addEventListener('abort', connectAbortListener, { once: true })
        connectEventListenerDestructor.defer(() => {
          signal.removeEventListener('abort', connectAbortListener)
        })
      }

      ws.addEventListener('error', connectErrorListener, { once: true })
      connectEventListenerDestructor.defer(() => {
        ws.removeEventListener('error', connectErrorListener)
      })

      ws.addEventListener('open', connectOpenListener, { once: true })
      connectEventListenerDestructor.defer(() => {
        ws.removeEventListener('open', connectOpenListener)
      })

      const eventForwardingDestructor = new SyncDestructor()

      ws.addEventListener('open', openEventForwarder)
      eventForwardingDestructor.defer(() => {
        ws.removeEventListener('open', openEventForwarder)
      })

      ws.addEventListener('message', messageEventForwarder)
      eventForwardingDestructor.defer(() => {
        ws.removeEventListener('message', messageEventForwarder)
      })

      ws.addEventListener('error', errorEventForwarder)
      eventForwardingDestructor.defer(() => {
        ws.removeEventListener('error', errorEventForwarder)
      })

      ws.addEventListener('close', closeEventForwarder)
      eventForwardingDestructor.defer(() => {
        ws.removeEventListener('close', closeEventForwarder)
      })

      function connectAbortListener(): void {
        assert(signal)

        connectEventListenerDestructor.execute()
        eventForwardingDestructor.execute()

        // 添加一个错误监听器以捕获`Error: WebSocket is closed before the connection is established`.
        // 浏览器上的WebSocket只会以警告形式打印此信息, 但ws包显然不打算匹配浏览器的行为.
        ws.addEventListener('error', pass, { once: true })
        ws.close()

        if (self.instance === ws) self.instance = undefined

        reject(signal.reason)
      }

      function connectErrorListener(err: ErrorEvent): void {
        connectEventListenerDestructor.execute()
        eventForwardingDestructor.execute()

        if (self.instance === ws) self.instance = undefined

        reject(err.error)
      }

      function connectOpenListener(event: OpenEvent): void {
        connectEventListenerDestructor.execute()

        while (self.unsentMessages.size) {
          const message = self.unsentMessages.dequeue()!
          self.send(message)
        }

        resolve()
      }

      function openEventForwarder(event: WebSocket.Event): void {
        self.emit('open', event)
      }

      function messageEventForwarder(event: WebSocket.MessageEvent): void {
        self.emit('message', event)
      }

      function errorEventForwarder(event: WebSocket.ErrorEvent): void {
        self.emit('error', event)
      }

      function closeEventForwarder(event: WebSocket.CloseEvent): void{
        self.emit('close', event)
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

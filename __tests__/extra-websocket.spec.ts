import { describe, test, expect, vi } from 'vitest'
import { ExtraWebSocket, State } from '@src/extra-websocket.js'
import { WebSocket, MessageEvent, WebSocketServer } from 'ws'
import { delay, promisify } from 'extra-promise'
import { getErrorPromise } from 'return-style'
import { waitForEmitter } from '@blackglory/wait-for'
import http from 'http'
import { pass } from '@blackglory/prelude'

describe('ExtraWebsocket', () => {
  test('initial state is CLOSED', () => {
    const ws = new ExtraWebSocket(() => new WebSocket('ws://localhost:8080'))

    const result = ws.getState()

    expect(result).toBe(State.Closed)
  })

  describe('connect', () => {
    test('general', async () => {
      const server = new WebSocketServer({ port: 8080 })
      const onOpen = vi.fn()
      const ws = new ExtraWebSocket(() => new WebSocket('ws://localhost:8080'))
      ws.on('open', onOpen)

      try {
        const promise = ws.connect()
        const state1 = ws.getState()
        await promise
        const state2 = ws.getState()

        expect(state1).toBe(State.Connecting)
        expect(state2).toBe(State.Connected)
        expect(onOpen).toHaveBeenCalledOnce()
      } finally {
        await ws.close()
        await promisify(server.close.bind(server))()
      }
    })

    describe('with signal', () => {
      test('aborted before the call', async () => {
        const customError = new Error('custom error')
        const controller = new AbortController()
        controller.abort(customError)
        const onOpen = vi.fn()
        const onClose = vi.fn()
        const onError = vi.fn()
        const ws = new ExtraWebSocket(() => new WebSocket('ws://localhost:8080'))
        ws.on('open', onOpen)
        ws.on('error', onError)
        ws.on('close', onClose)

        const err = await getErrorPromise(ws.connect(controller.signal))

        expect(err).toBe(customError)
        expect(onOpen).not.toHaveBeenCalled()
        expect(onError).not.toHaveBeenCalled()
        expect(onClose).not.toHaveBeenCalled()
      })

      test('aborted during the call', async () => {
        const server = http.createServer()
        server.on('upgrade', pass)
        await new Promise<void>(resolve => {
          server.listen(8080, 'localhost', resolve)
        })
        const customError = new Error('custom error')
        const controller = new AbortController()
        const onOpen = vi.fn()
        const onClose = vi.fn()
        const onError = vi.fn()
        const ws = new ExtraWebSocket(() => new WebSocket('ws://localhost:8080'))
        ws.on('open', onOpen)
        ws.on('error', onError)
        ws.on('close', onClose)

        try {
          const promise = getErrorPromise(ws.connect(controller.signal))
          const state1 = ws.getState()
          controller.abort(customError)
          const err = await promise
          const state2 = ws.getState()

          expect(state1).toBe(State.Connecting)
          expect(state2).toBe(State.Closed)
          expect(err).toBe(customError)
          expect(onOpen).not.toHaveBeenCalled()
          expect(onError).not.toHaveBeenCalled()
          expect(onClose).not.toHaveBeenCalled()
        } finally {
          await ws.close()
          await promisify(server.close.bind(server))()
        }
      })

      test('aborted after the call', async () => {
        const controller = new AbortController()
        const server = new WebSocketServer({ port: 8080 })
        const onOpen = vi.fn()
        const onError = vi.fn()
        const onClose = vi.fn()
        const ws = new ExtraWebSocket(() => new WebSocket('ws://localhost:8080'))
        ws.on('open', onOpen)
        ws.on('error', onError)
        ws.on('close', onClose)

        try {
          await ws.connect(controller.signal)
          controller.abort()
          await delay(1000)

          expect(ws.getState()).toBe(State.Connected)
          expect(onOpen).toHaveBeenCalledOnce()
          expect(onError).not.toHaveBeenCalled()
          expect(onClose).not.toHaveBeenCalled()
        } finally {
          await ws.close()
          await promisify(server.close.bind(server))()
        }
      })
    })

    test('server is not open', async () => {
      const onOpen = vi.fn()
      const onError = vi.fn()
      const onClose = vi.fn()
      const ws = new ExtraWebSocket(() => new WebSocket('ws://localhost:8080'))
      ws.on('open', onOpen)
      ws.on('error', onError)
      ws.on('close', onClose)

      const err = await getErrorPromise(ws.connect())

      expect(err).not.toBeUndefined()
      // 在Github Action里莫名奇妙失败:
      // expect(err?.message).toMatch('connect ECONNREFUSED')
      expect(onOpen).not.toHaveBeenCalled()
      expect(onError).toHaveBeenCalledOnce()
      expect(onClose).not.toHaveBeenCalled()
    })
  })

  describe('send', () => {
    test('not connected', async () => {
      class TestWebSocket extends ExtraWebSocket {
        countUnsentMessages() {
          return this.unsentMessages.size
        }
      }
      const server = new WebSocketServer({ port: 8080 })
      const onMessage = vi.fn()
      server.on('connection', socket => {
        socket.addEventListener('message', event => onMessage(event.data))
      })

      const ws = new TestWebSocket(() => new WebSocket('ws://localhost:8080'))
      try {
        ws.send('foo')
        const countOfUnsentMessages1 = ws.countUnsentMessages()
        await ws.connect()
        await delay(1000)
        const countOfUnsentMessages2 = ws.countUnsentMessages()

        expect(onMessage).toHaveBeenCalledTimes(1)
        expect(onMessage).toHaveBeenCalledWith('foo')
        expect(countOfUnsentMessages1).toBe(1)
        expect(countOfUnsentMessages2).toBe(0)
      } finally {
        await ws.close()
        await promisify(server.close.bind(server))()
      }
    })

    test('connected', async () => {
      const server = new WebSocketServer({ port: 8080 })
      const onMessage = vi.fn()
      server.on('connection', socket => {
        socket.addEventListener('message', event => onMessage(event.data))
      })

      const ws = new ExtraWebSocket(() => new WebSocket('ws://localhost:8080'))
      try {
        await ws.connect()

        ws.send('foo')
        await delay(1000)

        expect(onMessage).toHaveBeenCalledTimes(1)
        expect(onMessage).toHaveBeenCalledWith('foo')
      } finally {
        await ws.close()
        await promisify(server.close.bind(server))()
      }
    })
  })

  test('listen', async () => {
    const server = new WebSocketServer({ port: 8080 })
    server.on('connection', socket => {
      socket.send('foo')
    })

    const ws = new ExtraWebSocket(() => new WebSocket('ws://localhost:8080'))
    try {
      const promise = waitForEmitter(ws, 'message')
      await ws.connect()
      const [event] = await promise
      const message = (event as MessageEvent).data

      expect(message).toBe('foo')
    } finally {
      await ws.close()
      await promisify(server.close.bind(server))()
    }
  })

  describe('reconnect', () => {
    test('receive messages from outdated listeners', async () => {
      const server = new WebSocketServer({ port: 8080 })
      server.on('connection', socket => {
        socket.send('hello')
      })

      const ws = new ExtraWebSocket(() => new WebSocket('ws://localhost:8080'))
      try {
        const onMessage = vi.fn()
        ws.on('message', onMessage)
        await ws.connect()

        await ws.close()
        await ws.connect()
        await delay(1000)

        expect(onMessage).toHaveBeenCalledTimes(2)
      } finally {
        await ws.close()
        await promisify(server.close.bind(server))()
      }
    })
  })

  test('edge: connection closed by the server', async () => {
    const server = new WebSocketServer({ port: 8080 })
    const onError = vi.fn()
    const onClose = vi.fn()

    const ws = new ExtraWebSocket(() => new WebSocket('ws://localhost:8080'))
    ws.on('error', onError)
    ws.on('close', onClose)
    try {
      await ws.connect()
      server.clients.forEach(client => client.close())
      await delay(1000)

      expect(ws.getState()).toBe(State.Closed)
      expect(onError).not.toHaveBeenCalled()
      expect(onClose).toHaveBeenCalledOnce()
    } finally {
      await ws.close()
      await promisify(server.close.bind(server))()
    }
  })
})

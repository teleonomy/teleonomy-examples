import type { WebClient } from '@slack/web-api'
import type { EventBody } from './teammate.ts'

type Envelope = { ack: () => Promise<void>, type: string, body: EventBody }

export function listener(handle: (body: EventBody) => Promise<void>) {
  return async ({ ack, type, body }: Envelope) => {
    try {
      await ack()
      if (type === 'events_api') await handle(body)
    } catch { console.error('Slack delivery failed. Check connectivity and application permissions.') }
  }
}

export function threadedReply(web: WebClient) {
  return async (channel: string, thread_ts: string, text: string) => {
    // Keep fallback text from triggering Slack mentions or links.
    const fallback = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    await web.chat.postMessage({
      channel, thread_ts, text: fallback, mrkdwn: false, parse: 'none', unfurl_links: false, unfurl_media: false,
      blocks: [{ type: 'section', text: { type: 'plain_text', text } }],
    })
  }
}

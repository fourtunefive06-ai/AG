/* Outgoing message queue with two lanes and a per-channel pause.
   - urgent lane: account, payment, KYC and security messages (transactional, not broadcasts) always go first
   - normal lane: welcome, marketing and automation messages
   - pause(channel, ms, reason): when the email provider hits its limit or can't be reached, email stops being tried
     for a while; queued emails stay queued (nothing is marked failed) and WhatsApp keeps going */
"use strict";

function createSendQueue({ now = () => Date.now() } = {}) {
  const urgent = [], normal = [], inQueue = new Set(), paused = {};
  const isUrgent = m => !!m && m.category === "transactional" && !m.broadcast_id;
  return {
    isUrgent,
    // m: the message (or { id, category, broadcast_id }); front = put back at the head of its lane
    push(m, front = false) {
      if (!m || !m.id || inQueue.has(m.id)) return false;
      inQueue.add(m.id); const lane = isUrgent(m) ? urgent : normal;
      front ? lane.unshift(m.id) : lane.push(m.id); return true;
    },
    // Next message id whose channel isn't paused. channelOf(id) reads the message's channel.
    next(channelOf) {
      for (const lane of [urgent, normal]) {
        for (let i = 0; i < lane.length; i++) {
          const id = lane[i], ch = channelOf(id);
          if (ch && this.isPaused(ch)) continue;
          lane.splice(i, 1); inQueue.delete(id); return id;
        }
      }
      return null;
    },
    pause(channel, ms, reason) { paused[channel] = { until: now() + ms, reason: String(reason || "") }; return paused[channel].until; },
    isPaused(channel) { const p = paused[channel]; if (p && p.until > now()) return true; delete paused[channel]; return false; },
    pausedInfo() { const out = {}; for (const ch of Object.keys(paused)) if (this.isPaused(ch)) out[ch] = Object.assign({}, paused[ch]); return out; },
    size() { return urgent.length + normal.length; },
    counts() { return { urgent: urgent.length, normal: normal.length }; },
  };
}

module.exports = { createSendQueue };

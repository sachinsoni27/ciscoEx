/**
 * grok_client.js — All xAI Grok API calls
 * Supports grok-3-mini for fast/cheap inference
 */
window.GrokClient = {

  API_BASE: 'https://api.x.ai/v1',
  MODEL: 'grok-3-mini',

  /**
   * Ask Grok to answer multiple-choice questions (batched)
   * @param {Array<{question: string, answers: string[]}>} questionsData
   * @param {string} apiKey
   * @returns {Promise<{answers: Array|null, error: string|null}>}
   */
  async getAnswers(questionsData, apiKey) {
    if (!apiKey) return { answers: null, error: 'No API key set.' };
    if (!questionsData?.length) return { answers: null, error: 'No questions provided.' };

    const systemPrompt = `You are a Cisco NetAcad exam expert with deep knowledge of:
- Cisco Packet Tracer and network simulation
- CCNA networking fundamentals
- Network topologies, protocols (TCP/IP, UDP, ICMP, ARP, DHCP, DNS)
- Structured cabling, VLANs, routing, switching
- Network controllers and management systems
- Cisco IOS commands

For each question provided, analyze all answer options and select the correct one(s) based strictly on Cisco curriculum.

STRICT OUTPUT FORMAT:
- Return ONLY a valid JSON array — absolutely no explanation, markdown, or extra text
- Format: [{"question_index": 0, "selected_indices": [1]}, ...]
- selected_indices are 0-based indices into the answers array
- Single-answer (radio): exactly one index
- Multi-answer (checkbox): ALL correct indices`;

    const userPrompt = `Answer these Cisco NetAcad questions. Return ONLY the JSON array.

Questions:
${JSON.stringify(questionsData.map((q, i) => ({
  question_index: i,
  question: q.question,
  answers: q.answers
})), null, 2)}

Output format example: [{"question_index":0,"selected_indices":[2]},{"question_index":1,"selected_indices":[0,3]}]`;

    try {
      const response = await fetch(`${this.API_BASE}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: this.MODEL,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ],
          temperature: 0.05,
          max_tokens: 4096
        })
      });

      if (!response.ok) {
        const errText = await response.text();
        let errMsg = `HTTP ${response.status}`;
        try { errMsg = JSON.parse(errText).error?.message || errMsg; } catch (e) {}
        return { answers: null, error: `Grok API error: ${errMsg}` };
      }

      const data = await response.json();
      const rawText = data.choices?.[0]?.message?.content?.trim() || '';

      return this._parseAnswerArray(rawText);
    } catch (e) {
      return { answers: null, error: `Network error: ${e.message}` };
    }
  },

  /**
   * Ask Grok a single question (for exam questions one at a time)
   */
  async askSingle(questionText, options, apiKey) {
    if (!apiKey) return { answer: null, error: 'No API key set.' };

    const systemPrompt = `You are a Cisco Networking Academy expert.
You ONLY respond with the EXACT text of the correct answer option.
No explanation. No punctuation added. Just the answer text verbatim.`;

    const userPrompt = `Question: ${questionText}

Options:
${options.map((o, i) => `${i + 1}. ${o}`).join('\n')}

Which option is correct? Reply with ONLY the exact text of the correct answer.`;

    try {
      const response = await fetch(`${this.API_BASE}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: this.MODEL,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ],
          temperature: 0.05,
          max_tokens: 200
        })
      });

      if (!response.ok) {
        const errText = await response.text();
        let errMsg = `HTTP ${response.status}`;
        try { errMsg = JSON.parse(errText).error?.message || errMsg; } catch (e) {}
        return { answer: null, error: errMsg };
      }

      const data = await response.json();
      const answerText = data.choices?.[0]?.message?.content?.trim() || '';

      // Find best matching option
      const idx = this._matchAnswer(answerText, options);
      return { answer: { text: answerText, index: idx }, error: null };
    } catch (e) {
      return { answer: null, error: e.message };
    }
  },

  /**
   * Parse JSON array from Grok response
   */
  _parseAnswerArray(text) {
    // Try direct parse
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return { answers: parsed, error: null };
    } catch (e) {}

    // Try extracting JSON array from text
    const match = text.match(/\[[\s\S]*\]/);
    if (match) {
      try {
        const parsed = JSON.parse(match[0]);
        if (Array.isArray(parsed)) return { answers: parsed, error: null };
      } catch (e) {}
    }

    // Try code block
    const codeMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (codeMatch) {
      try {
        const parsed = JSON.parse(codeMatch[1]);
        if (Array.isArray(parsed)) return { answers: parsed, error: null };
      } catch (e) {}
    }

    return { answers: null, error: `Could not parse Grok response: ${text.slice(0, 200)}` };
  },

  /**
   * Find the best matching option index by text similarity
   */
  _matchAnswer(answerText, options) {
    const norm = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const normAnswer = norm(answerText);

    // Exact match
    let idx = options.findIndex(o => norm(o) === normAnswer);
    if (idx !== -1) return idx;

    // Contains match
    idx = options.findIndex(o => normAnswer.includes(norm(o)) || norm(o).includes(normAnswer));
    if (idx !== -1) return idx;

    // Partial overlap scoring
    let bestScore = 0;
    let bestIdx = 0;
    for (let i = 0; i < options.length; i++) {
      const words = norm(options[i]).split('');
      let score = 0;
      for (const w of words) {
        if (normAnswer.includes(w)) score++;
      }
      if (score > bestScore) { bestScore = score; bestIdx = i; }
    }
    return bestIdx;
  }
};

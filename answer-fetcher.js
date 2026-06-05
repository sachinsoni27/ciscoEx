/**
 * Answer Fetcher — Handles AI API communication
 * Manages retry logic, rate limiting, and response parsing
 */

const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 2000;

class AnswerFetcher {
  constructor(apiKey, model = 'grok-4.3') {
    this.apiKey = apiKey;
    this.model = model;
    this.baseUrl = 'https://api.x.ai/v1';
  }

  async fetchAnswers(questions) {
    const systemPrompt = this.buildSystemPrompt(questions.length);
    const userPrompt = this.buildUserPrompt(questions);

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const response = await fetch(`${this.baseUrl}/responses`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${this.apiKey}`
          },
          body: JSON.stringify({
            model: this.model,
            input: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt }
            ],
            temperature: 0.1,
            max_output_tokens: 8192,
            stream: false
          })
        });

        if (!response.ok) {
          const errBody = await response.text();
          let errMsg = `HTTP ${response.status}`;
          try {
            const errJson = JSON.parse(errBody);
            errMsg = errJson.error?.message || errMsg;
          } catch (e) {}
          
          // Rate limit — wait and retry
          if (response.status === 429) {
            const retryAfter = parseInt(response.headers.get('Retry-After') || '5');
            await this.delay(retryAfter * 1000);
            continue;
          }
          
          throw new Error(errMsg);
        }

        const data = await response.json();
        const output = data.output_text || '';

        return this.parseResponse(output, questions.length);

      } catch (e) {
        console.error(`[AnswerFetcher] Attempt ${attempt} failed:`, e.message);
        if (attempt === MAX_RETRIES) {
          throw e;
        }
        await this.delay(RETRY_DELAY_MS * attempt);
      }
    }
  }

  buildSystemPrompt(questionCount) {
    return `You are a Cisco NetAcad course assistant helping with ${questionCount} question(s).
For each question, determine the correct answer(s) based on Cisco networking curriculum knowledge.

Rules:
1. Return ONLY a valid JSON array - no other text
2. Each object: {"question_index": N, "selected_indices": [0-based indices], "explanation": "brief explanation"}
3. For single-answer (radio): selected_indices has exactly one index
4. For multi-answer (checkbox): selected_indices has all correct indices
5. Be precise - only select answers that are definitively correct
6. If unsure, select the most likely correct answer based on standard networking knowledge`;
  }

  buildUserPrompt(questions) {
    return `Answer the following Cisco NetAcad course questions.
Return ONLY a valid JSON array with the correct answer indices and brief explanations.

Questions:
${JSON.stringify(questions.map(q => ({
  question_index: q.index,
  question: q.questionText,
  options: q.optionTexts
})), null, 2)}`;
  }

  parseResponse(text, expectedCount) {
    // Extract JSON array from response
    const jsonMatch = text.match(/\[[\s\S]*\]/);
    if (!jsonMatch) {
      throw new Error('No JSON array found in response');
    }

    const parsed = JSON.parse(jsonMatch[0]);
    
    if (!Array.isArray(parsed)) {
      throw new Error('Response is not an array');
    }

    // Validate structure
    parsed.forEach((item, i) => {
      if (typeof item.question_index !== 'number') {
        throw new Error(`Item ${i} missing question_index`);
      }
      if (!Array.isArray(item.selected_indices)) {
        throw new Error(`Item ${i} missing selected_indices array`);
      }
    });

    return parsed;
  }

  delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// Export for use by content-scraper
window.AnswerFetcher = AnswerFetcher;

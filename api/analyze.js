export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  res.setHeader('Access-Control-Allow-Origin', '*');

  // Simple in-memory rate limiter
  const rateLimitMap = handler.rateLimitMap || (handler.rateLimitMap = new Map());
  const RATE_LIMIT = 20; // max 20 requests per hour per IP
  const WINDOW = 60 * 60 * 1000; // 1 hour

  function checkRateLimit(ip) {
    const now = Date.now();
    const userLimit = rateLimitMap.get(ip) || { count: 0, resetAt: now + WINDOW };

    if (now > userLimit.resetAt) {
      userLimit.count = 0;
      userLimit.resetAt = now + WINDOW;
    }

    userLimit.count++;
    rateLimitMap.set(ip, userLimit);

    return userLimit.count <= RATE_LIMIT;
  }

  const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
  if (!checkRateLimit(Array.isArray(ip) ? ip[0] : ip)) {
    return res.status(429).json({ error: 'Too many requests. Please try again later.' });
  }

  const { base64Image } = req.body;

  if (!base64Image) {
    return res.status(400).json({ error: 'No image provided' });
  }

  if (!process.env.OPENAI_API_KEY) {
    return res.status(500).json({ error: 'Server configuration error' });
  }

  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'gpt-4o',
        max_tokens: 1024,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image_url',
                image_url: {
                  url: `data:image/jpeg;base64,${base64Image}`,
                },
              },
              {
                type: 'text',
                text: 'Analyze this food image. Respond ONLY with a JSON object, no extra text, no markdown. Format: {"food":"name of food","calories":number,"protein":number,"carbs":number,"fat":number,"serving":"estimated serving size","estimated_grams":number}',
              },
            ],
          },
        ],
      }),
    });

    const data = await response.json();

    if (data.error) {
      return res.status(400).json({ error: data.error.message });
    }

    const text = data.choices[0].message.content || '';
    const clean = text.replace(/```json|```/g, '').trim();
    const result = JSON.parse(clean);

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    console.error('Analysis error:', error);
    return res.status(500).json({ error: 'Failed to analyze food' });
  }
}

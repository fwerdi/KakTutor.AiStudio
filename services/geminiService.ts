import { GoogleGenAI, Type } from "@google/genai";
import { EmotionState } from '../types';

// FIX: Per coding guidelines, initialize GoogleGenAI directly with process.env.API_KEY
// and remove runtime checks, as the key is assumed to be present.
const ai = new GoogleGenAI({ apiKey: process.env.API_KEY! });
const model = 'gemini-2.5-flash';

const validEmotions: EmotionState[] = ['Engaged', 'Confused', 'Neutral', 'Bored', 'Happy'];

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export const analyzeEmotionFromImage = async (base64ImageData: string): Promise<{ emotion: EmotionState; confidence: number }> => {
  // Enhanced prompt incorporating specific FACS Action Unit combinations, landmarks, and head pose for better accuracy.
  const prompt = `
    Analyze the student's facial expression in the provided image to determine their emotional state in an e-learning context.

    Focus on these key differentiators to distinguish subtle states:
    - **Confused vs. Bored:**
      - **Confusion** often involves muscle tension: furrowed brows (FACS AU4), squinting eyes (FACS AU7), and possibly pursed lips. The head might be tilted as if trying to understand a difficult concept.
      - **Boredom** often involves muscle relaxation: a slack jaw, droopy eyelids, a downward or unfocused gaze, or propping the head with a hand. The expression is generally passive and shows a lack of interest.
    - **Engaged vs. Neutral:**
      - **Engagement** is active: eyes are focused directly on the screen, there might be slight brow raising (FACS AU1+2) indicating curiosity, or subtle nodding.
      - **Neutral** is a passive baseline: a relaxed face with no strong muscle activation or clear emotional indicators.

    Based on your detailed analysis, provide a JSON object with your assessment. The JSON object must contain two keys:
    1.  "emotion": A single string, which must be one of: 'Engaged', 'Confused', 'Neutral', 'Bored', 'Happy'.
    2.  "confidence": A number between 0.0 and 1.0 representing your confidence in the assessment.

    Example output: {"emotion": "Confused", "confidence": 0.85}
  `;

  const imagePart = {
    inlineData: {
      data: base64ImageData,
      mimeType: 'image/jpeg'
    }
  };

  const textPart = { text: prompt };

  const MAX_RETRIES = 3;
  const INITIAL_BACKOFF_MS = 1000;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const response = await ai.models.generateContent({
          model: model,
          contents: { parts: [imagePart, textPart] },
          config: {
              // Updated system instruction for JSON output
              systemInstruction: `You are a machine learning model specialized in interpreting student emotions in an e-learning environment. Your analysis MUST be grounded in the Facial Action Coding System (FACS). Your task is to analyze an image, mentally note the active Action Units (AUs), and then provide your classification as a JSON object. Your final response MUST be ONLY a valid JSON object conforming to the provided schema. Do not include AUs, explanations, or any other text or markdown formatting in your output.`,
              responseMimeType: "application/json",
              responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                      emotion: {
                          type: Type.STRING,
                          enum: validEmotions,
                      },
                      confidence: {
                          type: Type.NUMBER,
                      }
                  },
                  required: ['emotion', 'confidence'],
              },
          }
      });
      
      try {
        const result = JSON.parse(response.text);

        if (result.emotion && validEmotions.includes(result.emotion) && typeof result.confidence === 'number') {
            return {
                emotion: result.emotion as EmotionState,
                // Clamp confidence between 0 and 1
                confidence: Math.max(0, Math.min(1, result.confidence))
            };
        }
        
        console.warn(`Gemini returned an invalid JSON structure: "${response.text}". Falling back to Neutral.`);
        return { emotion: 'Neutral', confidence: 0.5 };

      } catch (parseError) {
          console.error(`Failed to parse Gemini JSON response: "${response.text}"`, parseError);
          return { emotion: 'Error', confidence: 0 };
      }

    } catch (error) {
        console.error(`Attempt ${attempt} - Error analyzing emotion with Gemini:`, error);
      
        const errorMessage = error instanceof Error ? error.message : String(error);
        const isRetryable = errorMessage.includes('503') || errorMessage.includes('UNAVAILABLE') || errorMessage.includes('overloaded');
  
        if (isRetryable && attempt < MAX_RETRIES) {
          const backoffTime = INITIAL_BACKOFF_MS * Math.pow(2, attempt - 1);
          console.log(`Model is overloaded. Retrying in ${backoffTime}ms...`);
          await sleep(backoffTime);
        } else {
          // This was the last attempt or the error is not retryable
          console.error("Giving up after multiple retries.");
          return { emotion: "Error", confidence: 0 };
        }
    }
  }
  
  // This part should not be reached if MAX_RETRIES > 0, but it satisfies TypeScript
  return { emotion: "Error", confidence: 0 };
};
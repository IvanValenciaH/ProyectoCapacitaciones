import OpenAI from 'openai';
import { executeQuery } from '../db-setup/connection-manager.js';
import ytdl from 'ytdl-core';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config();

// Configuración de OpenAI
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY || OPENAI_API_KEY, // Cambiar por tu API key real
});

class AIService {
  constructor() {
    if (!process.env.OPENAI_API_KEY) {
      console.warn('⚠️ OPENAI_API_KEY no configurada. El servicio de IA no funcionará.');
    }
  }

  /**
   * Genera preguntas de evaluación usando IA basándose en el contenido del curso
   * @param {Object} courseData - Datos del curso (título, descripción, contenido)
   * @param {number} numQuestions - Número de preguntas a generar (default: 5)
   * @returns {Array} Array de preguntas con opciones y respuesta correcta
   */
  async generateQuestions(courseData, numQuestions = 5) {
    try {
      if (!process.env.OPENAI_API_KEY) {
        throw new Error('OPENAI_API_KEY no configurada');
      }

      const { title, description, content, contentType } = courseData;
      
      // Crear prompt contextual para OpenAI
      const prompt = this.createPrompt(title, description, content, contentType, numQuestions);
      
      console.log('🤖 Generando preguntas con IA para:', title);
      
      const completion = await openai.chat.completions.create({
        model: "gpt-3.5-turbo",
        messages: [
          {
            role: "system",
            content: "Eres un experto en crear evaluaciones educativas. Genera preguntas claras, relevantes y desafiantes basadas en el contenido proporcionado."
          },
          {
            role: "user",
            content: prompt
          }
        ],
        temperature: 0.7,
        max_tokens: 2000
      });

      const response = completion.choices[0].message.content;
      const questions = this.parseAIResponse(response);
      
      console.log(`✅ Generadas ${questions.length} preguntas con IA`);
      return questions;
      
    } catch (error) {
      console.error('❌ Error generando preguntas con IA:', error);
      throw error;
    }
  }

  /**
   * Crea el prompt para OpenAI basándose en el tipo de contenido
   */
  createPrompt(title, description, content, contentType, numQuestions) {
    let contentContext = '';
    
    if (contentType === 'youtube') {
      contentContext = `Contenido del video: ${content}`;
    } else if (contentType === 'file') {
      contentContext = `Contenido del documento: ${content}`;
    }

    return `
Genera ${numQuestions} preguntas de evaluación para el siguiente curso:

TÍTULO: ${title}
DESCRIPCIÓN: ${description}
${contentContext}

REQUISITOS:
- Cada pregunta debe ser clara y específica
- Las opciones deben ser plausibles pero solo una correcta
- El nivel de dificultad debe ser apropiado para el contenido
- Las preguntas deben cubrir diferentes aspectos del tema

FORMATO DE RESPUESTA (JSON):
[
  {
    "question": "Pregunta aquí",
    "options": ["Opción A", "Opción B", "Opción C", "Opción D"],
    "correctIndex": 0,
    "explanation": "Explicación breve de por qué es correcta"
  }
]

Solo responde con el JSON válido, sin texto adicional.
`;
  }

  /**
   * Parsea la respuesta de OpenAI a un formato utilizable
   */
  parseAIResponse(response) {
    try {
      // Limpiar la respuesta y extraer solo el JSON
      const jsonMatch = response.match(/\[[\s\S]*\]/);
      if (!jsonMatch) {
        throw new Error('No se encontró JSON válido en la respuesta');
      }

      const questions = JSON.parse(jsonMatch[0]);
      
      // Validar y limpiar las preguntas
      return questions.map(q => ({
        question: q.question?.trim() || '',
        options: (q.options || []).map(opt => opt?.trim() || ''),
        correctIndex: parseInt(q.correctIndex) || 0,
        explanation: q.explanation?.trim() || ''
      })).filter(q => 
        q.question && 
        q.options.length === 4 && 
        q.options.every(opt => opt) &&
        q.correctIndex >= 0 && 
        q.correctIndex <= 3
      );
      
    } catch (error) {
      console.error('❌ Error parseando respuesta de IA:', error);
      throw new Error('Respuesta de IA malformada');
    }
  }

  /**
   * Extrae transcripción de video de YouTube
   */
  async extractYouTubeTranscript(videoUrl) {
    try {
      console.log('📹 Extrayendo transcripción de YouTube:', videoUrl);
      
      // Obtener información del video
      const videoInfo = await ytdl.getInfo(videoUrl);
      const videoTitle = videoInfo.videoDetails.title;
      
      // Por ahora, usamos el título y descripción como contenido
      // En una implementación completa, podrías usar la API de YouTube para obtener subtítulos
      const description = videoInfo.videoDetails.description || '';
      
      return {
        title: videoTitle,
        content: `Título: ${videoTitle}\nDescripción: ${description}`,
        contentType: 'youtube'
      };
      
    } catch (error) {
      console.error('❌ Error extrayendo transcripción de YouTube:', error);
      throw error;
    }
  }

  /**
   * Analiza contenido de archivo (PDF, DOC, etc.)
   */
  async analyzeFileContent(filePath) {
    try {
      console.log('📄 Analizando contenido del archivo:', filePath);
      
      // Por ahora, leemos el nombre del archivo
      // En una implementación completa, podrías usar librerías como pdf-parse, mammoth, etc.
      const fileName = path.basename(filePath);
      const fileExtension = path.extname(filePath).toLowerCase();
      
      let content = `Archivo: ${fileName}`;
      
      // Aquí podrías agregar lógica específica para diferentes tipos de archivo
      if (fileExtension === '.pdf') {
        content += '\nTipo: Documento PDF';
      } else if (fileExtension === '.doc' || fileExtension === '.docx') {
        content += '\nTipo: Documento Word';
      } else if (fileExtension === '.mp4' || fileExtension === '.avi' || fileExtension === '.mov') {
        content += '\nTipo: Archivo de video';
      }
      
      return {
        title: fileName,
        content: content,
        contentType: 'file'
      };
      
    } catch (error) {
      console.error('❌ Error analizando archivo:', error);
      throw error;
    }
  }

  /**
   * Genera preguntas automáticamente para un curso existente
   */
  async generateQuestionsForCourse(courseId) {
    try {
      // Obtener datos del curso
      const [courses] = await executeQuery(
        'SELECT * FROM courses WHERE id = ?',
        [courseId]
      );

      if (courses.length === 0) {
        throw new Error('Curso no encontrado');
      }

      const course = courses[0];
      let courseData;

      // Determinar el tipo de contenido y extraer información
      if (course.video_url && course.video_url.includes('youtube.com')) {
        courseData = await this.extractYouTubeTranscript(course.video_url);
      } else if (course.video_url) {
        courseData = await this.analyzeFileContent(course.video_url);
      } else {
        // Solo usar título y descripción
        courseData = {
          title: course.title,
          content: course.description,
          contentType: 'text'
        };
      }

      // Generar preguntas con IA
      const questions = await this.generateQuestions(courseData);
      
      // Guardar las preguntas en la base de datos
      await this.saveQuestionsToDatabase(courseId, questions);
      
      return questions;
      
    } catch (error) {
      console.error('❌ Error generando preguntas para el curso:', error);
      throw error;
    }
  }

  /**
   * Guarda las preguntas generadas en la base de datos
   */
  async saveQuestionsToDatabase(courseId, questions) {
    try {
      // Eliminar preguntas existentes
      await executeQuery('DELETE FROM questions WHERE course_id = ?', [courseId]);
      
      // Insertar nuevas preguntas
      for (const question of questions) {
        await executeQuery(
          `INSERT INTO questions (course_id, question, option_1, option_2, option_3, option_4, correct_index) 
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            courseId,
            question.question,
            question.options[0],
            question.options[1],
            question.options[2],
            question.options[3],
            question.correctIndex
          ]
        );
      }
      
      console.log(`✅ ${questions.length} preguntas guardadas en la base de datos`);
      
    } catch (error) {
      console.error('❌ Error guardando preguntas en la base de datos:', error);
      throw error;
    }
  }
}

export default new AIService();

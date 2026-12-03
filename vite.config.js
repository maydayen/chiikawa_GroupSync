import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import { handleNodeAnalysisRequest } from './server/gemini.js'

function attachAnalysisEndpoint(middlewares, resolveApiKey) {
  middlewares.use('/api/analysis', (req, res) => {
    handleNodeAnalysisRequest(req, res, { apiKey: resolveApiKey() })
  })
}

function localAnalysisApiPlugin() {
  let modeName = 'development'
  const resolveApiKey = () => {
    const env = loadEnv(modeName, process.cwd(), '')
    return env.GEMINI_API_KEY || env.VITE_GEMINI_API_KEY || process.env.GEMINI_API_KEY
  }

  return {
    name: 'groupsync-local-analysis-api',
    configResolved(config) {
      modeName = config.mode
    },
    configureServer(server) {
      attachAnalysisEndpoint(server.middlewares, resolveApiKey)
    },
    configurePreviewServer(server) {
      attachAnalysisEndpoint(server.middlewares, resolveApiKey)
    }
  }
}

export default defineConfig({
  plugins: [vue(), localAnalysisApiPlugin()]
})

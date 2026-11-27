import { createClient } from './client'

const client = createClient()
try {
  await client.migrate()
} finally {
  await client.close()
}

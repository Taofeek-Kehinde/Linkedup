export function isAdminPagePasswordValid(password: unknown): boolean {
  const expectedPassword = process.env.ADMIN_PAGE_PASSWORD
  return Boolean(expectedPassword && typeof password === 'string' && password === expectedPassword)
}

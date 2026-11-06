"use client"

import { useRouter } from "next/navigation"

import { Button } from "@/components/ui/button"

export function LogoutButton() {
  const router = useRouter()
  async function logout() {
    await fetch("/api/login", { method: "DELETE" }).catch(() => null)
    router.replace("/login")
  }
  return (
    <Button variant="outline" onClick={logout}>
      Sair
    </Button>
  )
}

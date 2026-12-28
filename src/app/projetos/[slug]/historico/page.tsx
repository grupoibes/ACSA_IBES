"use client";

import { useParams } from "next/navigation";
import { HistoricoAcsa } from "@/components/projetos/historico-acsa";

export default function Page() {
  return <HistoricoAcsa slug={useParams<{ slug: string }>().slug} />;
}

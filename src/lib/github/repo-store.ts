import type { TrackedRepo } from "@/domain/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseGitHubRepoIdentifier } from "./commit-reader";

interface DbRepoRow {
  id: string;
  owner: string;
  name: string;
  full_name: string;
  alias: string;
  is_active: boolean;
  created_at: string;
}

function mapRepo(row: DbRepoRow): TrackedRepo {
  return {
    id: row.id,
    owner: row.owner,
    name: row.name,
    fullName: row.full_name,
    alias: row.alias,
    isActive: row.is_active,
    createdAt: row.created_at,
  };
}

export async function listTrackedRepos(): Promise<TrackedRepo[]> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("tracked_repos")
    .select("*")
    .order("created_at", { ascending: true });

  if (error) {
    throw new Error(`Gagal memuat daftar repo: ${error.message}`);
  }

  return ((data ?? []) as DbRepoRow[]).map(mapRepo);
}

export async function addTrackedRepo(input: {
  repo: string;
  alias?: string;
}): Promise<TrackedRepo> {
  const parsed = parseGitHubRepoIdentifier(input.repo);
  if (!parsed) {
    throw new Error(
      "Format repository tidak valid. Gunakan format owner/nama-repo atau URL GitHub.",
    );
  }

  const alias = input.alias?.trim() || parsed.name;
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from("tracked_repos")
    .upsert(
      {
        owner: parsed.owner,
        name: parsed.name,
        full_name: parsed.fullName,
        alias,
        is_active: true,
      },
      { onConflict: "full_name" },
    )
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(`Gagal menambah repository: ${error?.message ?? "unknown"}`);
  }

  return mapRepo(data as DbRepoRow);
}

export async function updateTrackedRepo(
  id: string,
  patch: { isActive?: boolean; alias?: string },
): Promise<TrackedRepo | null> {
  const supabase = createAdminClient();
  const payload: Record<string, unknown> = {};
  if (patch.isActive !== undefined) payload.is_active = patch.isActive;
  if (patch.alias !== undefined) payload.alias = patch.alias.trim();

  const { data, error } = await supabase
    .from("tracked_repos")
    .update(payload)
    .eq("id", id)
    .select("*")
    .maybeSingle();

  if (error) {
    throw new Error(`Gagal memperbarui repo: ${error.message}`);
  }

  return data ? mapRepo(data as DbRepoRow) : null;
}

export async function deleteTrackedRepoByIdOrAlias(
  idOrAlias: string,
): Promise<TrackedRepo | null> {
  const supabase = createAdminClient();
  const trimmed = idOrAlias.trim();

  const isUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      trimmed,
    );

  const query = supabase.from("tracked_repos").select("*");
  const { data: existing } = isUuid
    ? await query.eq("id", trimmed).maybeSingle()
    : await query.ilike("alias", trimmed).maybeSingle();

  if (!existing) return null;

  const { error } = await supabase
    .from("tracked_repos")
    .delete()
    .eq("id", (existing as DbRepoRow).id);

  if (error) {
    throw new Error(`Gagal menghapus repo: ${error.message}`);
  }

  return mapRepo(existing as DbRepoRow);
}

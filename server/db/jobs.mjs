const JOB_COLUMNS =
  'id,company_id,company,title,city,state,country,mode,category,subcategory,employment,experience,skills,description,destination,url,color,status,source_id,source_job_id,source_url,fingerprint,discovered_at,last_verified_at,expires_at,created_at,updated_at';

export function createJobRepository(supabase) {
  const { admin, unwrap } = supabase;

  async function queryJobs({
    publishedOnly = true,
    q = '',
    category = '',
    city = '',
    state = '',
    mode = '',
    employment = '',
    status = '',
    sort = 'newest',
    page = 1,
    pageSize = 20,
  } = {}) {
    const safePage = Math.max(1, Math.min(10000, Number(page) || 1));
    const safeSize = Math.max(1, Math.min(100, Number(pageSize) || 20));
    const from = (safePage - 1) * safeSize;
    const to = from + safeSize - 1;

    let query = admin.from('jobs').select(JOB_COLUMNS, { count: 'exact' });
    if (publishedOnly) {
      query = query
        .eq('status', 'Published')
        .or('expires_at.is.null,expires_at.gt.' + new Date().toISOString());
    } else if (status) {
      query = query.eq('status', status);
    }

    if (category) query = query.eq('category', category);
    if (city) query = query.ilike('city', city);
    if (state) query = query.ilike('state', state);
    if (mode) query = query.eq('mode', mode);
    if (employment) query = query.eq('employment', employment);

    const search = String(q || '').trim();
    if (search) {
      query = query.textSearch('search_tsv', search, { type: 'websearch', config: 'english' });
    }

    if (sort === 'title') query = query.order('title', { ascending: true }).order('id', { ascending: false });
    else if (sort === 'company') query = query.order('company', { ascending: true }).order('id', { ascending: false });
    else query = query.order('id', { ascending: false });

    const { data, error, count } = await query.range(from, to);
    const items = unwrap({ data, error }, 'Query jobs') || [];

    return {
      items,
      total: count ?? items.length,
      page: safePage,
      pageSize: safeSize,
    };
  }

  async function listCities() {
    const { data, error } = await admin
      .from('jobs')
      .select('city')
      .eq('status', 'Published')
      .neq('city', '')
      .order('city', { ascending: true })
      .limit(1000);
    const rows = unwrap({ data, error }, 'List job cities') || [];
    return [...new Set(rows.map((r) => r.city))];
  }

  async function getJob(id) {
    const numericId = Number(id);
    if (!Number.isInteger(numericId) || numericId <= 0) return null;
    const { data, error } = await admin
      .from('jobs')
      .select(JOB_COLUMNS)
      .eq('id', numericId)
      .maybeSingle();
    return unwrap({ data, error }, 'Get job');
  }

  async function saveJob(job, id = null, actorId = null) {
    const payload = {
      ...job,
      updated_by: actorId || null,
    };
    if (id) {
      const { data, error } = await admin
        .from('jobs')
        .update(payload)
        .eq('id', Number(id))
        .select(JOB_COLUMNS)
        .single();
      return unwrap({ data, error }, 'Update job');
    }
    payload.created_by = actorId || null;
    const { data, error } = await admin.from('jobs').insert(payload).select(JOB_COLUMNS).single();
    return unwrap({ data, error }, 'Create job');
  }

  return { queryJobs, listCities, getJob, saveJob };
}

// Optional Neo4j 5.26 template. Run statements separately on a designated database.
// Supply rows as the sources.json records with one 1024-value bge-m3 embedding each.
// Embed what + space + acceptance[0]. Wait until the index is ONLINE before querying.
CREATE VECTOR INDEX lf_queue_v4_embeddings IF NOT EXISTS FOR (t:LFQueueTaskV4) ON (t.embedding) OPTIONS {indexConfig: {`vector.dimensions`:1024,`vector.similarity_function`:'cosine'}};
UNWIND $rows AS row
MERGE (t:LFQueueTaskV4 {repo:'Dmikko/LivingFactory',issue:row.id})
SET t.what=row.what, t.acceptance=row.acceptance, t.questions=row.questions, t.firstFailure=row.reason, t.embedding=row.embedding
MERGE (p:LFQueuePRV4 {repo:'Dmikko/LivingFactory',number:row.pr})
MERGE (t)-[:LF_DELIVERED_BY]->(p)
WITH row,t,p UNWIND row.files AS path
MERGE (f:LFQueueFileV4 {repo:'Dmikko/LivingFactory',path:path})
MERGE (p)-[:LF_CHANGED]->(f)
RETURN count(DISTINCT t) AS tasks,count(DISTINCT p) AS prs,count(DISTINCT f) AS files;
// Pass a 1024-value query vector as embedding.
CALL db.index.vector.queryNodes('lf_queue_v4_embeddings',3,$embedding) YIELD node AS t,score
MATCH (t:LFQueueTaskV4 {repo:'Dmikko/LivingFactory'})-[:LF_DELIVERED_BY]->(p:LFQueuePRV4)-[:LF_CHANGED]->(f:LFQueueFileV4)
RETURN t.issue AS issue,p.number AS pr,t.what AS requirement,t.acceptance AS criteria,t.firstFailure AS failure,collect(DISTINCT f.path) AS paths, score ORDER BY score DESC;

import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { evaluate, parse } from "groq-js";
import { restoreBackup, runBackup, sealBackup } from "./cms-backup.mjs";

const key = randomBytes(32).toString("base64");
const env = {
  CMS_BACKUP_ENABLED:"1", CMS_BACKUP_KEY:key,
  CMS_BACKUP_READ_TOKEN:"example-read", CMS_BACKUP_STORAGE_KEY:"example-storage",
};
const ref = _ref => ({ _type:"reference", _ref });
const docs = [
  { _type:"album", _id:"album", title:"Private album" },
  { _type:"sanity.imageAsset", _id:"image-1", sha1hash:"test" },
  { _type:"photo", _id:"photo", sourceFilename:"private.jpg", album:ref("album"), image:{asset:ref("image-1")} },
  { _type:"pageContent", _id:"pageContent-home", pageKey:"home", sections:[{_key:"s", photos:[ref("photo")]}] },
  { _type:"story", _id:"drafts.story", title:"Private notes", coverPhoto:ref("photo") },
  { _type:"exhibitionProgram", _id:"exhibitionProgram", editions:[{chapters:[{frames:[ref("photo")]}]}] },
  { _type:"mapRoute", _id:"walk", stops:[{_key:"s1", photos:[ref("photo")]}] },
].map((doc,i)=>({...doc,_rev:"v"+i}));

test("CMS backup stays offline unless explicitly enabled and fully configured", async () => {
  const fetcher = () => { throw new Error("unexpected request"); };
  for (const name of Object.keys(env)) {
    assert.deepEqual(await runBackup({...env,[name]:""},fetcher),{skipped:true});
  }
  await assert.rejects(runBackup({...env,CMS_BACKUP_KEY:"weak"},fetcher),/Invalid backup key/);
});

test("encrypted drill restores drafts, nested references and site settings exactly", () => {
  const backup = sealBackup(docs,key);
  assert.equal(backup.includes("Private notes"), false);
  assert.notDeepEqual(backup,sealBackup(docs,key));
  const snapshot = restoreBackup(backup,key);
  assert.deepEqual(snapshot.documents,docs);
  assert.deepEqual(snapshot.summary,{documents:7,assets:1,drafts:1,references:6,unresolvedWeak:0});
  assert.throws(()=>restoreBackup(backup,randomBytes(32).toString("base64")));
  assert.throws(()=>restoreBackup(backup.subarray(0,-1),key));
  backup[backup.length-1]^=1;
  assert.throws(()=>restoreBackup(backup,key));
});

test("saved page versions preserve JSON bodies and report expired historical references", () => {
  const body = JSON.stringify({sections:[{photos:[ref("photo"),ref("retired")]}]});
  const saved = {_id:"drafts.gallery-snapshot-test",_type:"gallerySnapshot",_rev:"v2",sourceId:"pageContent-home",body};
  const result = restoreBackup(sealBackup([...docs,saved],key),key);
  assert.equal(result.documents.at(-1).body,body);
  assert.equal(result.summary.unresolvedWeak,1);
  assert.equal(result.summary.references,9);
  assert.throws(()=>sealBackup([...docs,{...saved,body:"bad"}],key));
  assert.throws(()=>sealBackup([...docs,{...saved,_id:"public-copy"}],key),/Invalid saved version/);
});

test("corrupt graphs, duplicate IDs and non-content documents cannot pass the drill", () => {
  assert.throws(()=>sealBackup(docs.slice(1),key),/Unresolved/);
  assert.throws(()=>sealBackup([...docs,docs[0]],key),/duplicate/);
  assert.throws(()=>sealBackup([{_type:"privatePairing",_id:"test",_rev:"1"}],key),/Invalid/);
  const weak = [{...docs[0],related:[{...ref("missing"),_weak:true}]}];
  assert.equal(restoreBackup(sealBackup(weak,key),key).summary.unresolvedWeak,1);
});

test("private inventory uses a type allowlist, rejects mixed revisions and verifies stored ciphertext", async () => {
  const inventory = [...docs, {_type:"pairing",_id:"private",_rev:"1"}, {...docs[0],_id:"versions.v.album"},
    ...Array.from({length:100},(_,i)=>({...docs[0],_id:"album-"+i}))];
  let bytes, writes=0, changed=false, corrupt=false;
  const fetcher = async (input, options) => {
    const url = new URL(input);
    assert.equal(options.redirect,"error");
    if(url.hostname.endsWith(".api.sanity.io")) {
      assert.equal(options.method,"POST");
      assert.equal(options.headers.AccessKey,undefined);
      const {query,params} = JSON.parse(options.body);
      const result = await (await evaluate(parse(query),{params,dataset:inventory})).get();
      if (changed && !("after" in params)) result[0]._rev="different";
      return Response.json({result});
    }
    assert.equal(url.hostname,"sg.storage.bunnycdn.com");
    assert.match(url.pathname,/^\/queenstown-gallery-originals\/cms-private\//);
    assert.equal(options.headers.Authorization,undefined);
    if (options.method==="PUT") {
      writes++;
      bytes = options.body;
      return new Response(null);
    }
    return new Response(corrupt ? "bad" : bytes);
  };
  assert.equal((await runBackup(env,fetcher)).documents,107);
  assert.equal(restoreBackup(bytes,key).documents.length,107);
  changed=true;
  await assert.rejects(runBackup(env,fetcher),/changed/);
  assert.equal(writes,1);
  changed=false;
  corrupt=true;
  await assert.rejects(runBackup(env,fetcher),/mismatch/);
});

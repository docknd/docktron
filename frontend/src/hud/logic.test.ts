import { describe,it,expect } from 'vitest';
import { layoutFor,splitSentences,isBanking,parseTimer,fmtClock,teachParse,speculative,makePersona,personaAllowed } from './logic';
describe('hud logic',()=>{
  it('layouts',()=>{expect(layoutFor(360,800)).toBe('phone');expect(layoutFor(768,1024)).toBe('tablet-portrait');expect(layoutFor(1200,800)).toBe('tablet-landscape');expect(layoutFor(600,960)).toBe('tablet-portrait');});
  it('sentences',()=>{expect(splitSentences('One. Two! Three')).toEqual(['One.','Two!','Three']);});
  it('banking',()=>{expect(isBanking('open Monzo')).toBe(true);expect(isBanking('open maps')).toBe(false);});
  it('timer',()=>{expect(parseTimer('set a timer for 5 minutes')).toBe(300);expect(fmtClock(65)).toBe('1:05');});
  it('teach',()=>{expect(teachParse('when I say lights out, I mean torch off')).toEqual({phrase:'lights out',meaning:'torch off'});});
  it('speculative safe only',()=>{expect(speculative('set a timer')?.kind).toBe('timer');expect(speculative('send a text')).toBeNull();expect(speculative('delete that')).toBeNull();});
  it('persona',()=>{const p=makePersona('example.com','a@b.co',()=>0.1);expect(p.password.length).toBe(18);expect(personaAllowed('example.com')).toBe(true);expect(personaAllowed('monzo.com')).toBe(false);});
});

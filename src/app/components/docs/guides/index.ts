import type { Guide } from '../guide';
import { JSON_GUIDES } from './json';
import { ENCODE_GUIDES } from './encode';
import { TEXT_GUIDES } from './text';
import { GENERATOR_GUIDES } from './generators';
import { DEBUG_GUIDES } from './debug';
import { SECURITY_GUIDES } from './security';
import { PRODUCTIVITY_GUIDES } from './productivity';
import { TIME_GUIDES } from './time';
import { FILES_GUIDES } from './files';

/** Every tool's guide. Write a new one in the file of its category. */
export const GUIDES: Guide[] = [...JSON_GUIDES, ...ENCODE_GUIDES, ...TEXT_GUIDES, ...GENERATOR_GUIDES, ...DEBUG_GUIDES, ...SECURITY_GUIDES, ...PRODUCTIVITY_GUIDES, ...TIME_GUIDES, ...FILES_GUIDES];

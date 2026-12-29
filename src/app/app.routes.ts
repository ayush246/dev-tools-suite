import { Routes } from '@angular/router';
import { LayoutComponent } from './components/layout/layout.component';

// All paths render the Layout, which handles keep-alive tool switching internally.
export const routes: Routes = [
  // Old address of the Image Editor.
  { path: 'image-redactor', redirectTo: 'image-editor' },
  // Date & Working-Days Calculator became part of My Calendar (2026-12-25).
  { path: 'date-calculator', redirectTo: 'calendar' },
  { path: '**', component: LayoutComponent }
];
